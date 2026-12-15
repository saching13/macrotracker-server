import { SyncEngine } from '../../src/sync/engine';
import { SyncHttpError } from '../../src/sync/types';
import { device } from '../../test/device';
import { FakeServer, FakeTransport } from '../../test/fake-server';
import { sampleRow } from '../../test/rows';
import { ManualClock, settle } from '../../test/timers';

/* The engine's protocol handling, one behavior at a time, against the fake server. */

const workout = (overrides: Record<string, unknown> = {}) => sampleRow('fit_workouts', overrides);
const setup = async () => {
  const clock = new ManualClock();
  const server = new FakeServer({ now: clock.now });
  return { clock, server };
};

describe('first connect', () => {
  it('uploads offline edits to an empty server', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const w = workout();
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: w }]);
    const s = await a.engine.sync();
    expect(s).toMatchObject({ phase: 'idle', pending: 0, error: null });
    expect(server.snapshot()).toStrictEqual({ [`fit_workouts/${String(w.id)}`]: w });
    expect(await a.store.meta()).toMatchObject({
      accountId: server.accountId,
      serverId: server.serverId,
      cursor: server.rev,
      bootstrapped: true,
    });
  });

  it('merges with a server that already has data', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const theirs = workout({ title: 'from the web' });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: theirs }]);
    await a.engine.sync();

    const b = await device(server, { clock });
    const mine = workout({ title: 'logged offline' });
    await b.store.write([{ table: 'fit_workouts', op: 'upsert', row: mine }]);
    await b.engine.sync();
    expect(await b.snapshot()).toStrictEqual(server.snapshot());
    expect(Object.keys(server.snapshot())).toHaveLength(2);
  });

  it('pulls in pages', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.store.write(
      Array.from({ length: 10 }, () => ({
        table: 'fit_workouts' as const,
        op: 'upsert' as const,
        row: workout(),
      })),
    );
    await a.engine.sync();
    const b = await device(server, { clock, pullLimit: 3 });
    const before = server.calls.pull;
    await b.engine.sync();
    expect(server.calls.pull - before).toBe(4);
    expect(await b.snapshot()).toStrictEqual(server.snapshot());
    expect((await b.store.meta()).cursor).toBe(server.rev);
  });
});

describe('push results', () => {
  it('a lost reply is resent with the same change ids and not applied twice', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.engine.sync();
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    const [entry] = await a.store.outbox(1);
    let calls = 0;
    a.transport.fault = () => (++calls === 2 ? 'lost-reply' : 'ok'); // status ok, push served but lost
    expect(await a.engine.sync()).toMatchObject({ phase: 'offline', pending: 1 });
    const rev = server.rev;
    a.transport.fault = () => 'ok';
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(server.receipts.has(entry!.change_id)).toBe(true);
    expect(server.results.duplicate).toBe(1);
    // Nothing applied again: only the pull happened since.
    expect(server.rev).toBe(rev);
  });

  it('a stale edit gives way to the newer server row, even one already pulled past', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const b = await device(server, { clock });
    const w = workout({ notes: 'original' });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: w }]);
    await a.engine.sync();
    await b.engine.sync();

    // a edits first but can't push; b edits later and pushes; a then pulls while its edit is pending.
    clock.t += 1000;
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: { ...w, notes: 'a (older)' } }]);
    clock.t += 1000;
    await b.store.write([{ table: 'fit_workouts', op: 'upsert', row: { ...w, notes: 'b (newer)' } }]);
    await b.engine.sync();
    await a.store.applyPull(server.pull((await a.store.meta()).cursor, 100).changes, server.rev);
    expect((await a.store.rows('fit_workouts'))[0]!.notes).toBe('a (older)'); // pending: not overwritten
    expect(a.store.stats.skippedPending).toBe(1);

    await a.engine.sync();
    expect(server.results.stale).toBe(1);
    expect((await a.store.rows('fit_workouts'))[0]!.notes).toBe('b (newer)');
    expect(await a.snapshot()).toStrictEqual(server.snapshot());
  });

  it('an edit made while its row is on the wire stays pending and goes next', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.engine.sync();
    const w = workout({ notes: 'first' });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: w }]);
    let once = false;
    a.transport.during = async () => {
      if (once || server.calls.push === 0) return;
      once = true;
      clock.t += 10;
      await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: { ...w, notes: 'second' } }]);
    };
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(server.calls.push).toBe(2);
    expect(server.snapshot()[`fit_workouts/${String(w.id)}`]!.notes).toBe('second');
  });

  it('a refused new row is set aside and deleted locally, not retried', async () => {
    const { clock, server } = await setup();
    // A server whose rules are newer than this app's.
    server.extraRules.push((table, row) => (table === 'fit_workouts' && row.title === 'bad' ? 'no' : null));
    const a = await device(server, { clock });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout({ title: 'bad' }) }]);
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 1 });
    expect(server.results.rejected).toBe(1);
    expect(await a.snapshot()).toStrictEqual(server.snapshot());
    expect(server.snapshot()).toStrictEqual({});
    await a.engine.sync();
    expect(server.results.rejected).toBe(1);
  });

  it('a refused edit gives way to the server’s row', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const b = await device(server, { clock });
    const w = workout({ title: 'fine' });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: w }]);
    await a.engine.sync();
    // Other rows move the account's rev on, so a's cursor is well past w's rev.
    await b.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    await b.engine.sync();
    await a.engine.sync();
    server.extraRules.push((table, row) => (table === 'fit_workouts' && row.title === 'bad' ? 'no' : null));
    clock.t += 1000;
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: { ...w, title: 'bad' } }]);
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 1 });
    expect((await a.store.rows('fit_workouts')).find((x) => x.id === w.id)!.title).toBe('fine');
    expect(await a.snapshot()).toStrictEqual(server.snapshot());
    expect((await a.store.meta()).cursor).toBe(server.rev);
  });

  it('a refused re-created row (undo) gets the server’s tombstone back', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const w = workout({ title: 'fine' });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: w }]);
    await a.engine.sync();
    clock.t += 1000;
    await a.store.write([{ table: 'fit_workouts', op: 'delete', id: String(w.id) }]);
    await a.engine.sync();
    server.extraRules.push((table) => (table === 'fit_workouts' ? 'no' : null));
    clock.t += 1000;
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: w }]);
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 1 });
    expect(await a.snapshot()).toStrictEqual({});
  });

  it('a deleted row only comes back through an insert (undo)', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const b = await device(server, { clock });
    const w = workout();
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: w }]);
    await a.engine.sync();
    await b.engine.sync();
    clock.t += 1000;
    await a.store.write([{ table: 'fit_workouts', op: 'delete', id: String(w.id) }]);
    await a.engine.sync();
    // b hasn't heard: its edit is an update, and the delete wins.
    clock.t += 1000;
    await b.store.write([{ table: 'fit_workouts', op: 'upsert', row: { ...w, notes: 'late edit' } }]);
    await b.engine.sync();
    expect(server.snapshot()).toStrictEqual({});
    expect(await b.snapshot()).toStrictEqual({});
    // Undo on a: re-created, so it's an insert and comes back.
    clock.t += 1000;
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: w }]);
    expect((await a.store.outbox(1))[0]!.op).toBe('insert');
    await a.engine.sync();
    await b.engine.sync();
    expect(await b.snapshot()).toStrictEqual(server.snapshot());
    expect(Object.keys(server.snapshot())).toHaveLength(1);
  });
});

describe('local writes', () => {
  it.each([
    ['fit_routine_sets', { reps_min: 12, reps_max: 8 }, 'reps_min is more than reps_max'],
    ['fit_workouts', { ended_at: '2026-10-30T06:00:00.000Z' }, 'ended_at is before started_at'],
    ['fit_settings', { goal_weight_min_kg: 80, goal_weight_max_kg: 70 }, 'goal_weight_min_kg'],
    ['fit_schedule_moves', { from_date: '2026-12-01', to_date: '2026-12-01' }, 'same day'],
    ['fit_schedule', { mode: 'weekly', slots: [{ slot: 8, routine_id: null }] }, 'ISO weekdays'],
  ] as const)('refuse what the server would: %s', async (table, overrides, message) => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const ok = workout();
    const bad = sampleRow(table, overrides);
    await expect(
      a.store.write([
        { table: 'fit_workouts', op: 'upsert', row: ok },
        { table, op: 'upsert', row: bad },
      ]),
    ).rejects.toThrow(new RegExp(message));
    // Nothing written, not even the valid row in the same batch.
    expect(await a.store.pendingCount()).toBe(0);
    expect(await a.snapshot()).toStrictEqual({});
  });

  it('tag untagged data with the signed-in account', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }], { accountId: 'acct-1' });
    expect((await a.store.meta()).accountId).toBe('acct-1');
    // Already tagged: a later write doesn't retag.
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }], { accountId: 'acct-2' });
    expect((await a.store.meta()).accountId).toBe('acct-1');
  });
});

describe('local stamps', () => {
  it('only go forward, even when the measured offset shrinks', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.store.setMeta({ clockOffsetMs: 5000 });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    const first = (await a.store.meta()).lastChangeMs;
    await a.store.setMeta({ clockOffsetMs: 0 });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    const [e1, e2] = await a.store.outbox(2);
    expect(Date.parse(e2!.changed_at)).toBe(first + 1);
    expect(Date.parse(e2!.changed_at)).toBeGreaterThan(Date.parse(e1!.changed_at));
  });

  it('are on the server clock after the first status call', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock, skewMs: -90_000 });
    await a.engine.sync();
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    expect(Date.parse((await a.store.outbox(1))[0]!.changed_at)).toBe(clock.now());
  });
});

describe('the server changed', () => {
  it('a server restored from a backup gets the rows it lost back', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const kept = workout({ title: 'before the backup' });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: kept }]);
    await a.engine.sync();
    const backup = server.backup();
    const lost = workout({ title: 'after the backup' });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: lost }]);
    await a.engine.sync();

    server.restore(backup);
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle' });
    expect(Object.keys(server.snapshot()).sort()).toEqual(
      [`fit_workouts/${String(kept.id)}`, `fit_workouts/${String(lost.id)}`].sort(),
    );
    expect(await a.snapshot()).toStrictEqual(server.snapshot());
    expect((await a.store.meta()).cursor).toBe(server.rev);
  });

  it('a server restored from a backup gets back the versions it lost, not its older copies', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const b = await device(server, { clock });
    const edited = workout({ notes: 'v1' });
    const deleted = workout({ notes: 'doomed' });
    const untouched = workout({ notes: 'same' });
    await a.store.write(
      [edited, deleted, untouched].map((row) => ({
        table: 'fit_workouts' as const,
        op: 'upsert' as const,
        row,
      })),
    );
    await a.engine.sync();
    const backup = server.backup();
    clock.t += 1000;
    await a.store.write([
      { table: 'fit_workouts', op: 'upsert', row: { ...edited, notes: 'v2 (after the backup)' } },
      { table: 'fit_workouts', op: 'delete', id: String(deleted.id) },
    ]);
    await a.engine.sync();
    const expected = await a.snapshot();

    server.restore(backup);
    clock.t += 1000;
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
    expect(server.snapshot()).toStrictEqual(expected);
    expect(await a.snapshot()).toStrictEqual(expected);
    expect((await a.store.meta()).cursor).toBe(server.rev);
    // Another phone hears the restored versions too.
    await b.engine.sync();
    expect(await b.snapshot()).toStrictEqual(expected);
  });

  it('a version sent back after a restore keeps its own time, so a newer edit still wins', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const b = await device(server, { clock });
    const w = workout({ notes: 'v1' });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: w }]);
    await a.engine.sync();
    await b.engine.sync();
    const backup = server.backup();
    clock.t += 1000;
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: { ...w, notes: 'a (older)' } }]);
    await a.engine.sync();
    server.restore(backup);
    clock.t += 1000;
    // b edits later than a did, offline; a then sends its lost version back before b syncs.
    await b.store.write([{ table: 'fit_workouts', op: 'upsert', row: { ...w, notes: 'b (newer)' } }]);
    clock.t += 1000;
    await a.engine.sync();
    expect(server.snapshot()[`fit_workouts/${String(w.id)}`]!.notes).toBe('a (older)');
    await b.engine.sync();
    await a.engine.sync();
    expect(server.snapshot()[`fit_workouts/${String(w.id)}`]!.notes).toBe('b (newer)');
    expect(await a.snapshot()).toStrictEqual(server.snapshot());
    expect(await b.snapshot()).toStrictEqual(server.snapshot());
  });

  it('a pull answering cursor_ahead starts over from 0', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    await a.engine.sync();
    const pull = a.transport.pull.bind(a.transport);
    let thrown = false;
    a.transport.pull = async (since, limit) => {
      if (!thrown) {
        thrown = true;
        throw new SyncHttpError(409, 'cursor_ahead', 'behind');
      }
      return pull(since, limit);
    };
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(server.calls.bootstrap).toBeGreaterThan(0);
    expect(await a.snapshot()).toStrictEqual(server.snapshot());
  });

  it('a server rebuilt from scratch gets this phone’s rows', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    await a.engine.sync();
    const rebuilt = new FakeServer({ now: clock.now, serverId: '00000000-0000-4000-8000-0000000000bb' });
    a.transport.server = rebuilt;
    await a.engine.sync();
    expect(rebuilt.snapshot()).toStrictEqual(await a.snapshot());
    // The bootstrap moved the rev: pulled up to it in the same run, nothing left for the next.
    expect((await a.store.meta()).cursor).toBe(rebuilt.rev);
    const pulls = rebuilt.calls.pull;
    await a.engine.sync();
    expect(rebuilt.calls.pull).toBe(pulls);
  });

  it('rows a bootstrap refuses are counted as rejected, once', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.store.write([
      { table: 'fit_workouts', op: 'upsert', row: workout({ title: 'bad' }) },
      { table: 'fit_workouts', op: 'upsert', row: workout({ title: 'good' }) },
    ]);
    await a.engine.sync();
    const rebuilt = new FakeServer({ now: clock.now, serverId: '00000000-0000-4000-8000-0000000000bb' });
    rebuilt.extraRules.push((table, row) => (table === 'fit_workouts' && row.title === 'bad' ? 'no' : null));
    a.transport.server = rebuilt;
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', rejected: 1 });
    expect(Object.keys(rebuilt.snapshot())).toHaveLength(1);
    await a.store.setMeta({ bootstrapped: false });
    expect(await a.engine.sync()).toMatchObject({ rejected: 1 });
  });

  it('another account: a synced copy is replaced, never uploaded', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    await a.engine.sync();
    const other = new FakeServer({ now: clock.now, accountId: '00000000-0000-4000-8000-000000000002' });
    const theirs = await device(other, { clock });
    await theirs.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout({ title: 'theirs' }) }]);
    await theirs.engine.sync();

    a.transport.server = other;
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle' });
    expect(await a.snapshot()).toStrictEqual(other.snapshot());
    expect(Object.keys(other.snapshot())).toHaveLength(1);
  });

  it('untagged changes are tagged at engine start and never reach another account', async () => {
    const { clock, server } = await setup();
    const first = '00000000-0000-4000-8000-000000000001';
    // Signed in as the first account, but offline: no status ever succeeds.
    const a = await device(server, { clock, accountId: first });
    a.transport.fault = () => 'offline';
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    await a.engine.sync();
    expect((await a.store.meta()).accountId).toBe(first);
    a.engine.stop();

    // Signed out; someone else signs in on this phone.
    const other = new FakeServer({ now: clock.now, accountId: '00000000-0000-4000-8000-000000000002' });
    const transport = new FakeTransport(other);
    const engine = new SyncEngine({
      store: a.store,
      transport,
      accountId: other.accountId,
      now: clock.now,
      timers: clock,
    });
    expect(await engine.sync()).toMatchObject({ phase: 'blocked', error: { code: 'account_mismatch' } });
    expect(transport.sent).toBe(0);
    expect(other.snapshot()).toStrictEqual({});
  });

  it('another account’s synced copy is forgotten at engine start', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock, accountId: server.accountId });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    await a.engine.sync();
    a.engine.stop();
    const other = new FakeServer({ now: clock.now, accountId: '00000000-0000-4000-8000-000000000002' });
    const engine = new SyncEngine({
      store: a.store,
      transport: new FakeTransport(other),
      accountId: other.accountId,
      now: clock.now,
      timers: clock,
    });
    expect(await engine.sync()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(await a.snapshot()).toStrictEqual({});
    expect(other.snapshot()).toStrictEqual({});
  });

  it('reset clears an account mismatch', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.engine.sync();
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    const other = new FakeServer({ now: clock.now, accountId: '00000000-0000-4000-8000-000000000002' });
    a.transport.server = other;
    expect(await a.engine.sync()).toMatchObject({ phase: 'blocked' });
    await a.store.reset();
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', pending: 0, error: null });
    expect(other.snapshot()).toStrictEqual({});
  });

  it('another account with unsynced changes: blocked, nothing uploaded', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.engine.sync();
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    const other = new FakeServer({ now: clock.now, accountId: '00000000-0000-4000-8000-000000000002' });
    a.transport.server = other;
    expect(await a.engine.sync()).toMatchObject({
      phase: 'blocked',
      pending: 1,
      error: { code: 'account_mismatch' },
    });
    expect(other.calls.push + other.calls.bootstrap).toBe(0);
  });
});

describe('schema versions', () => {
  it.each([
    [{ min: 3, max: 3 }, 'app_update_required'],
    [{ min: 0, max: 0 }, 'server_update_required'],
  ])('a server accepting %o blocks sync: %s', async (schema, code) => {
    const { clock, server } = await setup();
    server.schema = schema;
    const a = await device(server, { clock });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    expect(await a.engine.sync()).toMatchObject({ phase: 'blocked', error: { code } });
    expect(server.calls.push).toBe(0);
    // Blocked: edits and retries don't knock again; the user (or the next launch) does.
    a.engine.trigger('local-write');
    a.engine.trigger('retry');
    clock.advance(60_000);
    await settle();
    expect(server.calls.status).toBe(1);
  });

  it('a 409 from push blocks too', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    a.transport.push = async () => {
      throw new SyncHttpError(409, 'app_update_required', 'Update the app');
    };
    expect(await a.engine.sync()).toMatchObject({ phase: 'blocked', error: { code: 'app_update_required' } });
  });
});

describe('retries and triggers', () => {
  it('backs off exponentially with jitter while offline, and recovers', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock, random: () => 1, backoff: { baseMs: 1000, maxMs: 8000 } });
    a.transport.fault = () => 'offline';
    expect(await a.engine.sync()).toMatchObject({ phase: 'offline', error: { code: 'offline' } });
    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      delays.push(...clock.delays());
      clock.advance(clock.delays()[0]!);
      await settle();
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 8000]);
    expect(server.calls.status).toBe(0);

    a.transport.fault = () => 'ok';
    clock.advance(clock.delays()[0]!);
    await settle();
    expect(a.engine.getSnapshot()).toMatchObject({ phase: 'idle', error: null, retryAt: null });
    expect(clock.delays()).toEqual([]);
  });

  it('jitter keeps at least half the delay', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock, random: () => 0, backoff: { baseMs: 1000 } });
    a.transport.fault = () => 'server-error';
    expect(await a.engine.sync()).toMatchObject({ phase: 'error', error: { code: 'unavailable' } });
    expect(clock.delays()).toEqual([500]);
  });

  it('a manual sync goes now and resets the backoff', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock, random: () => 1, backoff: { baseMs: 1000 } });
    a.transport.fault = () => 'offline';
    await a.engine.sync();
    clock.advance(1000);
    await settle();
    expect(clock.delays()).toEqual([2000]);
    a.engine.trigger('manual');
    await settle();
    expect(clock.delays()).toEqual([1000]);
  });

  it('client errors wait for the next trigger instead of retrying', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    a.transport.status = async () => {
      throw new SyncHttpError(404, 'not_found', 'Fitness is off on this server');
    };
    expect(await a.engine.sync()).toMatchObject({
      phase: 'error',
      error: { code: 'not_found' },
      retryAt: null,
    });
    expect(clock.delays()).toEqual([]);
  });

  it('syncs a quiet moment after local edits, but not later than the cap', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock, debounceMs: 2000, maxDebounceMs: 5000 });
    await a.engine.sync();
    const pushes = server.calls.push;
    for (let i = 0; i < 5; i++) {
      await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
      a.engine.trigger('local-write');
      clock.advance(1500);
      await settle();
    }
    // Edits 1.5 s apart never leave 2 s of quiet: the cap (5 s after the first) forced a sync,
    // and the edit after it waits for its own quiet moment.
    expect(server.calls.push).toBe(pushes + 1);
    expect(a.engine.getSnapshot().pending).toBe(1);
    clock.advance(2000);
    await settle();
    expect(server.calls.push).toBe(pushes + 2);
    expect(a.engine.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0 });
  });

  it('runs never overlap; a sync asked for during one runs once after it', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    let inFlight = 0;
    let most = 0;
    const status = a.transport.status.bind(a.transport);
    a.transport.status = async () => {
      most = Math.max(most, ++inFlight);
      await settle(2);
      inFlight--;
      return status();
    };
    await Promise.all([a.engine.sync(), a.engine.sync(), a.engine.sync()]);
    expect(most).toBe(1);
    expect(server.calls.status).toBe(2);
  });

  it('does not pull when nothing changed', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    await a.engine.sync();
    const pulls = server.calls.pull;
    await a.engine.sync();
    expect(server.calls.pull).toBe(pulls);
  });

  it('a sync asked for during a run that fails without a retry still runs', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    const status = a.transport.status.bind(a.transport);
    let calls = 0;
    a.transport.status = async (o) => {
      if (++calls === 1) {
        a.engine.trigger('manual'); // the user taps "Sync now" while the first run is out
        throw new SyncHttpError(404, 'not_found', 'Fitness is off on this server');
      }
      return status(o);
    };
    expect(await a.engine.sync()).toMatchObject({ phase: 'error', retryAt: null });
    clock.advance(0);
    await settle();
    expect(calls).toBe(2);
    expect(a.engine.getSnapshot()).toMatchObject({ phase: 'idle', error: null });
  });

  it('stop() during a run aborts it: no more requests, nothing written', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    await a.engine.sync();
    await a.store.write([{ table: 'fit_workouts', op: 'upsert', row: workout() }]);
    const before = await a.store.meta();
    a.transport.during = async () => {
      if (server.calls.push > 0) a.engine.stop(); // signed out while the push is on the wire
    };
    const sent = a.transport.sent;
    await a.engine.sync();
    expect(a.transport.sent - sent).toBe(2); // status, push; no pull
    // The push's answer was never applied: the change is still pending, the cursor unmoved.
    expect(await a.store.pendingCount()).toBe(1);
    expect(await a.store.meta()).toStrictEqual(before);
    a.engine.trigger('manual');
    await settle();
    expect(a.transport.sent - sent).toBe(2);
  });

  it('stop() cancels timers and ignores triggers', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    a.transport.fault = () => 'offline';
    await a.engine.sync();
    expect(clock.delays()).toHaveLength(1);
    a.engine.stop();
    expect(clock.delays()).toEqual([]);
    a.engine.trigger('manual');
    await settle();
    expect(a.engine.getSnapshot().phase).toBe('offline');
  });
});
