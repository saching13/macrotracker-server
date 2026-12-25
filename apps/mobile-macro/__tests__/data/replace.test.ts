import type { LocalWrite, WireRow } from '@macrotracker/mobile-core/sync';
import { type backup, SYNC_TABLES, syncKeyColumn, type SyncTable } from '@macrotracker/shared';
import { toggleFavorite } from '../../src/data/actions';
import type { MacroData } from '../../src/data/macro-data';
import { readAccount, replaceAll } from '../../src/data/replace';
import { reference_foods, reference_stars, sync_outbox } from '../../src/db/schema';
import { testData } from '../../test/db';
import { markSynced } from '../../test/plan-rows';
import { sampleRow } from '../../test/rows';

/* Replacing the account's data with a file's. Every row is made up. */

const CHANGED = 'Your account changed. Try again.';
const food = (id: string, source: string, name = id) => ({
  ...(sampleRow('foods', { id, name, source }) as Record<string, unknown>),
});
const reference = (id: string, source: string, name = id) => {
  const { is_favorite: _f, archived: _a, ...row } = food(id, source, name);
  return row;
};
const replacement = (over: Partial<backup.Replacement> = {}): backup.Replacement => ({
  upserts: [],
  deletes: [],
  unreadable: [],
  indb: [],
  stars: [],
  counts: Object.fromEntries(SYNC_TABLES.map((t) => [t, 0])) as Record<SyncTable, number>,
  ...over,
});

/** An account with a weigh-in, and what's only on the phone: a USDA food, an INDB one, both starred. */
async function account({ synced = true } = {}) {
  const t = await testData();
  await t.data.write([
    { table: 'weight_entries', op: 'upsert', row: sampleRow('weight_entries', { id: 'w1' }) },
  ]);
  for (const row of [reference('u1', 'usda'), reference('i1', 'indb')]) {
    t.db
      .insert(reference_foods)
      .values(row as never)
      .run();
  }
  for (const food_id of ['u1', 'i1']) t.db.insert(reference_stars).values({ food_id }).run();
  if (synced) markSynced(t.data);
  t.db.delete(sync_outbox).run();
  t.writes.length = 0;
  const phone = () => ({
    foods: t.db.select().from(reference_foods).orderBy(reference_foods.id).all(),
    stars: t.db
      .select()
      .from(reference_stars)
      .orderBy(reference_stars.food_id)
      .all()
      .map((s) => s.food_id),
  });
  const everything = () => ({ rows: readAccount(t.data).rows, ...phone() });
  return { ...t, phone, everything };
}
const NEXT = replacement({
  upserts: [{ table: 'weight_entries', row: sampleRow('weight_entries', { id: 'w2' }) }],
  deletes: [{ table: 'weight_entries', id: 'w1' }],
  indb: [food('i2', 'indb', 'Made-up curry')],
  stars: ['i2'],
});

it('readAccount gives every synced row', async () => {
  const t = await testData();
  const rows = Object.fromEntries(SYNC_TABLES.map((table) => [table, [sampleRow(table)]]));
  await t.data.write(
    SYNC_TABLES.map((table): LocalWrite<SyncTable> => ({ table, op: 'upsert', row: rows[table]![0]! })),
  );
  expect(readAccount(t.data).rows).toEqual(rows);
});

it('changes the rows, the Indian recipes and the stars, and leaves USDA’s foods', async () => {
  const t = await account();
  const seen: number[] = [];
  const before = t.data.version(['reference_foods', 'reference_stars']);
  t.data.subscribe(() => seen.push(t.data.version(['reference_foods', 'reference_stars'])));
  await replaceAll(t.data, NEXT, readAccount(t.data).version);
  expect((await t.store.rows('weight_entries')).map((w) => w.id)).toEqual(['w2']);
  // The file has no i1; it stays, so an entry here can still say its name.
  expect(t.phone().foods).toEqual([
    reference('i1', 'indb'),
    reference('i2', 'indb', 'Made-up curry'),
    reference('u1', 'usda'),
  ]);
  expect(t.phone().stars).toEqual(['i2']);
  expect((await t.store.outbox(10)).map((e) => [e.id, e.op])).toEqual([
    ['w2', 'insert'],
    ['w1', 'delete'],
  ]);
  expect(seen.at(-1)).toBeGreaterThan(before); // the lists of foods are read again
});

it('an INDB food without the newer columns is taken too', async () => {
  const t = await account();
  const { nutrients: _n, archived: _a, ...old } = food('i2', 'indb');
  await replaceAll(t.data, replacement({ indb: [old] }), readAccount(t.data).version);
  expect(t.phone().foods[1]).toEqual({ ...reference('i2', 'indb'), nutrients: null });
});

it.each([
  ['a row the server would refuse', { upserts: [{ table: 'weight_entries', row: { id: 'w3' } }] }],
  ['a food that can’t be stored', { indb: [{ ...food('i2', 'indb'), name: null }] }],
  ['a star that can’t be stored', { stars: ['i2', 'i2'] }],
] as [string, Partial<backup.Replacement>][])('%s: nothing changes at all', async (_what, bad) => {
  const t = await account();
  const before = t.everything();
  await expect(replaceAll(t.data, { ...NEXT, ...bad }, readAccount(t.data).version)).rejects.toThrow();
  expect(t.everything()).toEqual(before);
  expect(await t.store.pendingCount()).toBe(0);
});

it('waits for the first full sync', async () => {
  const t = await account({ synced: false });
  const before = t.everything();
  await expect(replaceAll(t.data, NEXT, readAccount(t.data).version)).rejects.toThrow(
    'Your account is still syncing to this phone.',
  );
  expect(t.everything()).toEqual(before);
});

describe('stops when something changed since the rows were read', () => {
  const weight = (id: string): WireRow => sampleRow('weight_entries', { id });
  const changes: [string, (t: Awaited<ReturnType<typeof account>>) => Promise<unknown>][] = [
    ['an edit here', (t) => t.data.write([{ table: 'weight_entries', op: 'upsert', row: weight('w1') }])],
    ['a deletion here', (t) => t.data.write([{ table: 'weight_entries', op: 'delete', id: 'w1' }])],
    ['a star', (t) => toggleFavorite(t.data, 'u1')],
    [
      'a row from another device',
      (t) =>
        t.store.applyPull(
          [
            {
              table: 'weight_entries',
              id: 'w9',
              rev: 9,
              changed_at: '2026-12-02T00:00:00.000Z',
              deleted: false,
              row: weight('w9'),
            } as never,
          ],
          9,
        ),
    ],
  ];
  it.each(changes)('%s', async (_what, change) => {
    const t = await account();
    const { version } = readAccount(t.data);
    await change(t);
    const before = t.everything();
    await expect(replaceAll(t.data, NEXT, version)).rejects.toThrow(CHANGED);
    expect(t.everything()).toEqual(before);
  });

  it('but not for a sync that brought nothing', async () => {
    const t = await account();
    const { version } = readAccount(t.data);
    await t.store.applyPull([], 9);
    await t.store.setMeta({ lastSyncedAt: '2026-12-03T00:00:00.000Z' });
    await expect(replaceAll(t.data, NEXT, version)).resolves.toBeUndefined();
  });

  it('nor twice from a double tap', async () => {
    const t = await account();
    const { version } = readAccount(t.data);
    const both = await Promise.allSettled([1, 2].map(() => replaceAll(t.data, NEXT, version)));
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(t.writes).toHaveLength(1);
  });
});

/** `n` rows as an account has them: mostly diary entries. */
const many = (n: number, prefix: string) =>
  Array.from({ length: n }, (_, i): { table: SyncTable; row: WireRow } => {
    const table = i % 10 === 0 ? 'weight_entries' : i % 10 === 1 ? 'foods' : 'log_entries';
    return { table, row: sampleRow(table, { id: `${prefix}-${i}` }) };
  });

it('replaces 10,000 rows in one transaction', async () => {
  const t = await account();
  await t.data.write(many(10_000, 'old').map((w) => ({ ...w, op: 'upsert' })));
  const have = readAccount(t.data);
  const id = (table: SyncTable, row: WireRow) => String(row[syncKeyColumn(table)]);
  const next = replacement({
    upserts: many(10_000, 'new'),
    deletes: SYNC_TABLES.flatMap((table) => have.rows[table].map((row) => ({ table, id: id(table, row) }))),
    indb: Array.from({ length: 1000 }, (_, i) => food(`i-${i}`, 'indb')),
    stars: ['u1'],
  });
  expect(next.deletes).toHaveLength(10_001);
  const transaction = jest.spyOn(t.db, 'transaction');
  const from = performance.now();
  await replaceAll(t.data, next, have.version);
  // eslint-disable-next-line no-console -- how long it takes is worth seeing
  console.info(`10,001 rows replaced by 10,000: ${Math.round(performance.now() - from)} ms`);
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(count(t.data)).toBe(10_000);
}, 60_000);

const count = (data: MacroData) =>
  Object.values(readAccount(data).rows).reduce((sum, rows) => sum + rows.length, 0);
