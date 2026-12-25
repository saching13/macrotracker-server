import { randomUUID } from 'node:crypto';
import { createApiClient } from '@macrotracker/api-client';
import {
  InvalidRowError,
  SqliteStore,
  apiTransport,
  syncTables,
  type LocalWrite,
} from '@macrotracker/mobile-core/sync';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { ManualClock, settle } from '../../test/timers';
import { ToyServer, toyDb, toyDomain, toyPhone, type ToyTable } from '../../test/toy-domain';

/*
 * packages/mobile-core's sync with a domain that isn't fitness: one table
 * keyed by `id` and one by `key`, storing 0/1 and JSON text. (The fitness
 * domain's own tests, in __tests__/sync, cover the protocol in depth.)
 */

const note = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  body: `note ${id}`,
  done: 0,
  tags: '["a", "b"]',
  ...over,
});
const pref = (key: string, value = '{"x": 1}') => ({ key, value });
const upsert = (table: ToyTable, row: Record<string, unknown>): LocalWrite<ToyTable> => ({
  table,
  op: 'upsert',
  row,
});

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';

let clock: ManualClock;
let server: ToyServer;
beforeEach(() => {
  clock = new ManualClock();
  server = new ToyServer(clock.now);
});

describe('local writes', () => {
  it('go to the outbox under each table’s key, and are pushed as stored', async () => {
    const { store, engine } = await toyPhone(server, clock);
    await engine.sync();
    await store.write([upsert('notes', note('n1', { done: 1 })), upsert('a_prefs', pref('theme'))]);
    expect(await store.outbox(10)).toMatchObject([
      { table: 'notes', id: 'n1', op: 'insert', row: note('n1', { done: 1 }) },
      { table: 'a_prefs', id: 'theme', op: 'insert', row: pref('theme') },
    ]);

    expect(await engine.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
    expect(server.pushes).toHaveLength(1);
    expect(server.pushes[0]!.schema_version).toBe(5);
    // 0/1 and JSON text travel exactly as stored.
    expect(server.rows.get('notes/n1')!.row).toStrictEqual(note('n1', { done: 1 }));
    expect(server.rows.get('a_prefs/theme')!.row).toStrictEqual(pref('theme'));
  });

  it('keep one pending change per row, and know an update from an insert, in a `key` table too', async () => {
    const { store, engine } = await toyPhone(server, clock);
    await store.write([upsert('a_prefs', pref('theme', '1'))]);
    await store.write([upsert('a_prefs', pref('theme', '2'))]);
    expect(await store.outbox(10)).toMatchObject([{ id: 'theme', op: 'insert', row: pref('theme', '2') }]);
    await engine.sync();
    const rev = server.rows.get('a_prefs/theme')!.rev;

    clock.advance(1000);
    await store.write([upsert('a_prefs', pref('theme', '3'))]);
    // base_rev: the rev was recorded under the key.
    expect(await store.outbox(10)).toMatchObject([{ id: 'theme', op: 'update', base_rev: rev }]);
    await store.write([{ table: 'a_prefs', op: 'delete', id: 'theme' }]);
    expect(await store.rows('a_prefs')).toEqual([]);
    expect(await store.outbox(10)).toMatchObject([{ id: 'theme', op: 'delete', base_rev: rev }]);
    await engine.sync();
    expect(server.rows.get('a_prefs/theme')!.deleted).toBe(true);
  });

  it('are refused by the row schemas and the domain’s rule, writing nothing', async () => {
    const { store } = await toyPhone(server, clock);
    const good = upsert('a_prefs', pref('ok'));
    await expect(store.write([good, upsert('notes', note('n1', { done: true }))])).rejects.toThrow();
    await expect(store.write([good, upsert('notes', note('n1', { body: 'forbidden' }))])).rejects.toThrow(
      InvalidRowError,
    );
    expect(await store.rows('a_prefs')).toEqual([]);
    expect(await store.pendingCount()).toBe(0);
  });

  it('change the app’s own tables in the same transaction, all or nothing', async () => {
    const { store, db } = await toyPhone(server, clock);
    db.run('create table own (id text primary key)');
    const own = () => db.all<{ id: string }>('select id from own');
    const changed = jest.fn();
    store.onChange(changed);
    const write = (id: string, fail: boolean) =>
      store.write([upsert('notes', note(id))], {
        also: (tx) => {
          tx.run(`insert into own values ('${id}')`);
          if (fail) throw new Error('full');
        },
      });
    await expect(write('n1', true)).rejects.toThrow('full');
    expect([await store.rows('notes'), own(), await store.pendingCount()]).toEqual([[], [], 0]);
    expect(changed).not.toHaveBeenCalled();
    await write('n2', false);
    expect([await store.rows('notes'), own()]).toEqual([[note('n2')], [{ id: 'n2' }]]);
  });

  it('a refused change is undone by its key', async () => {
    const { store, engine } = await toyPhone(server, clock);
    server.put('a_prefs', pref('theme', 'server'));
    await engine.sync();
    server.refuse = new Set(['theme', 'new']);
    clock.advance(1000);
    await store.write([upsert('a_prefs', pref('theme', 'mine')), upsert('a_prefs', pref('new'))]);
    expect(await engine.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 2 });
    expect(await store.rows('a_prefs')).toEqual([pref('theme', 'server')]);
  });
});

describe('pull', () => {
  it('applies rows and deletes by each table’s key, and records when they changed', async () => {
    const { store, engine } = await toyPhone(server, clock, { pullLimit: 1 });
    server.put('notes', note('n1'));
    server.put('a_prefs', pref('theme'));
    server.put('a_prefs', pref('gone'));
    await engine.sync();
    expect(await store.rows('notes')).toStrictEqual([note('n1')]);
    expect(await store.rows('a_prefs')).toStrictEqual([pref('gone'), pref('theme')]);
    expect([...(await store.changedAt('a_prefs')).keys()].sort()).toEqual(['gone', 'theme']);

    server.put('a_prefs', pref('gone'), true);
    server.put('a_prefs', pref('theme', 'new'));
    await engine.sync();
    expect(await store.rows('a_prefs')).toStrictEqual([pref('theme', 'new')]);
  });

  it('skips a row with a pending change', async () => {
    const { store, engine } = await toyPhone(server, clock);
    server.put('a_prefs', pref('theme', 'server'));
    server.put('notes', note('n1'));
    // Edited while the pull that carries the server's version is in flight.
    server.duringPull = async () => {
      server.duringPull = null;
      clock.advance(1000);
      await store.write([upsert('a_prefs', pref('theme', 'mine'))]);
    };
    await engine.sync();
    expect(store.stats.skippedPending).toBe(1);
    expect(await store.rows('a_prefs')).toEqual([pref('theme', 'mine')]);
    expect(await store.rows('notes')).toEqual([note('n1')]);
    expect(server.rows.get('a_prefs/theme')!.row).toEqual(pref('theme', 'mine'));
  });
});

describe('bootstrap', () => {
  /** A phone whose rows were synced to a server that no longer has them. */
  async function filled(options: Parameters<typeof toyPhone>[2]) {
    const p = await toyPhone(server, clock, options);
    await p.store.write([
      ...['k3', 'k1', 'k2'].map((k) => upsert('a_prefs', pref(k))),
      ...['n2', 'n1'].map((n) => upsert('notes', note(n))),
    ]);
    p.db.delete(syncTables.sync_outbox).run();
    return p;
  }

  it('pages through every row once, by table then key', async () => {
    const { engine, store } = await filled({ bootstrapBatch: 2 });
    await store.write([upsert('a_prefs', pref('k2', 'edited'))]);
    expect(await engine.sync()).toMatchObject({ phase: 'idle', pending: 0 });
    const keys = server.bootstraps.map((b) => b.rows.map(({ row }) => row.key ?? row.id));
    // k2 has a pending change, so it's pushed instead.
    expect(keys).toEqual([
      ['k1', 'k3'],
      ['n1', 'n2'],
    ]);
    expect(server.bootstraps.every((b) => b.schema_version === 5)).toBe(true);
    expect([...server.rows.keys()].sort()).toEqual([
      'a_prefs/k1',
      'a_prefs/k2',
      'a_prefs/k3',
      'notes/n1',
      'notes/n2',
    ]);
    expect(server.rows.get('a_prefs/k2')!.row).toEqual(pref('k2', 'edited'));
  });

  it('continues inside a `key` table', async () => {
    const { store } = await filled({});
    const page = await store.bootstrapRows({ table: 'a_prefs', id: 'k1' }, 3);
    expect(page.map((r) => `${r.table}/${r.id}`)).toEqual(['a_prefs/k2', 'a_prefs/k3', 'notes/n1']);
  });
});

it('gives a server restored from a backup back what it lost, by key', async () => {
  const { store, engine } = await toyPhone(server, clock);
  await store.write([upsert('a_prefs', pref('theme')), upsert('notes', note('n1'))]);
  await engine.sync();
  server.rows.clear();
  server.rev = 0;
  expect(await engine.sync()).toMatchObject({ phase: 'idle', pending: 0 });
  expect(server.rows.get('a_prefs/theme')!.row).toEqual(pref('theme'));
  expect(server.rows.get('notes/n1')!.row).toEqual(note('n1'));
});

describe('accounts', () => {
  it('another account is refused while changes are unsynced', async () => {
    const { store, engine } = await toyPhone(server, clock, { accountId: B });
    await store.write([upsert('a_prefs', pref('theme'))], { accountId: A });
    server.accountId = B;
    expect(await engine.sync()).toMatchObject({
      phase: 'blocked',
      pending: 1,
      error: { code: 'account_mismatch' },
    });
    expect(server.pushes).toEqual([]);
    expect(await store.rows('a_prefs')).toEqual([pref('theme')]);

    // The way out: forget this phone's data, then sync the new account.
    await store.reset();
    expect(await engine.sync()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(await store.rows('a_prefs')).toEqual([]);
    expect(server.rows.size).toBe(0);
  });

  it('another account replaces a fully synced copy, unless other work is held', async () => {
    const held = { n: 1, count: () => held.n, clear: () => void (held.n = 0) };
    const { store, engine } = await toyPhone(server, clock, { held });
    await store.write([upsert('a_prefs', pref('theme')), upsert('notes', note('n1'))], { accountId: A });
    await engine.sync();
    expect(await store.claim(B)).toBe('mismatch');
    held.n = 0;
    expect(await store.claim(B)).toBe('ok');
    expect(await store.rows('a_prefs')).toEqual([]);
    expect(await store.rows('notes')).toEqual([]);
  });

  it('held work hears when the server may have lost what it had, and only then', async () => {
    let lost = 0;
    const held = { count: () => 0, clear: () => undefined, serverLost: () => void lost++ };
    const { store, engine } = await toyPhone(server, clock, { held });
    await store.write([upsert('notes', note('n1'))], { accountId: A });
    await engine.sync();
    await engine.sync();
    expect(lost).toBe(0);
    // Restored from a backup.
    await store.requeueNewer(0);
    expect(lost).toBe(1);
    // Another server, or the same one made anew.
    await store.setMeta({ serverId: 'another', cursor: 0 });
    expect(lost).toBe(2);
    await store.setMeta({ serverId: 'another', cursor: 5 });
    expect(lost).toBe(2);
  });

  it('reset forgets every table, the queue, the revs, the state and held work', async () => {
    const held = { n: 2, count: () => held.n, clear: () => void (held.n = 0) };
    const { db, store, engine } = await toyPhone(server, clock, { held });
    await store.write([upsert('a_prefs', pref('theme')), upsert('notes', note('n1'))]);
    await engine.sync();
    await store.write([upsert('a_prefs', pref('theme', 'later'))]);
    await store.reset();
    for (const t of [...Object.values(toyDomain.tables), ...Object.values(syncTables)]) {
      expect(db.select().from(t).all()).toEqual([]);
    }
    expect(held.n).toBe(0);
  });
});

it('refuses a domain whose local table lacks its key column', async () => {
  const db = await toyDb();
  const tables = { ...toyDomain.tables, a_prefs: sqliteTable('a_prefs', { id: text().primaryKey() }) };
  expect(() => new SqliteStore(db, { ...toyDomain, tables }, { uuid: randomUUID })).toThrow(
    'The local table a_prefs has no key column',
  );
});

it('the transport calls the domain’s own routes', async () => {
  const seen: string[] = [];
  const api = createApiClient({
    baseUrl: 'http://h',
    getAccessToken: () => 't',
    fetch: async (r) => {
      seen.push(`${r.method} ${r.url} ${await r.text()}`);
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  const t = apiTransport<ToyTable>(api, 'toy');
  await t.status();
  await t.pull(3, 10);
  await t.push({ schema_version: 5, client_now: 'now', changes: [] });
  await t.bootstrap({ schema_version: 5, rows: [{ table: 'a_prefs', row: pref('k', 'v') }] });
  expect(seen).toEqual([
    'GET http://h/toy/v1/sync/status ',
    'GET http://h/toy/v1/sync/pull?since=3&limit=10 ',
    'POST http://h/toy/v1/sync/push {"schema_version":5,"client_now":"now","changes":[]}',
    'POST http://h/toy/v1/sync/bootstrap {"schema_version":5,"rows":[{"table":"a_prefs","row":{"key":"k","value":"v"}}]}',
  ]);
});

describe('telling screens what changed', () => {
  it('names the tables of each committed edit, pull and reset', async () => {
    const phone = await toyPhone(server, clock);
    const seen: string[][] = [];
    const stop = phone.store.onChange((tables) => seen.push([...tables].sort()));
    await phone.store.write([{ table: 'notes', op: 'upsert', row: note('a') }]);
    expect(seen.splice(0)).toEqual([['notes']]);

    server.put('a_prefs', { key: 'theme', value: 'dark' });
    await phone.engine.sync();
    expect(seen.splice(0)).toEqual([['a_prefs', 'notes']]);
    // Nothing new: a sync that changes no rows says nothing.
    await phone.engine.sync();
    expect(seen.splice(0)).toEqual([]);

    await phone.store.reset();
    expect(seen.splice(0)).toEqual([['a_prefs', 'notes']]);
    stop();
    await phone.store.write([{ table: 'notes', op: 'upsert', row: note('b') }]);
    expect(seen).toEqual([]);
  });

  it('says nothing about an edit that was refused, and can be asked from inside', async () => {
    const phone = await toyPhone(server, clock);
    let rows = -1;
    phone.store.onChange(() => void phone.store.rows('notes').then((r) => (rows = r.length)));
    await expect(
      phone.store.write([{ table: 'notes', op: 'upsert', row: note('a', { body: 'forbidden' }) }]),
    ).rejects.toThrow();
    await settle();
    expect(rows).toBe(-1);
    await phone.store.write([{ table: 'notes', op: 'upsert', row: note('a') }]);
    await settle();
    expect(rows).toBe(1);
  });
});
