import { SyncHttpError } from '../../src/sync/types';
import { device } from '../../test/device';
import { FakeServer } from '../../test/fake-server';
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

  it('sets refused changes aside instead of retrying them', async () => {
    const { clock, server } = await setup();
    const a = await device(server, { clock });
    // Valid by the row schema, refused by the server's domain rule.
    const bad = sampleRow('fit_routine_sets', { reps_min: 12, reps_max: 8 });
    await a.store.write([{ table: 'fit_routine_sets', op: 'upsert', row: bad }]);
    expect(await a.engine.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 1 });
    expect(server.results.rejected).toBe(1);
    await a.engine.sync();
    expect(server.results.rejected).toBe(1);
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
    [{ min: 2, max: 2 }, 'app_update_required'],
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
