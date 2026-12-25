import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  backup,
  SYNC_TABLES,
  syncKeyColumn,
  SYNCED_META_KEYS,
  type SyncTable,
  USER_FOOD_SOURCES,
} from '../src/index.js';

/** The Flutter app's backup of made-up data, and its rows after restoring it (scripts/gen-switch-fixtures.sh). */
const fixture = (name: string) => readFileSync(new URL(`../../../fixtures/switch/${name}`, import.meta.url));
const oldFile = fixture('old-app.json').toString();
const oldRows = JSON.parse(fixture('old-app-rows.json').toString()) as Record<string, backup.WireRow[]>;

type Rows = Record<SyncTable, backup.WireRow[]>;
const empty = (): Rows => Object.fromEntries(SYNC_TABLES.map((t) => [t, []])) as unknown as Rows;
const file = (tables: Record<string, backup.WireRow[]>): backup.Backup => ({
  schema_version: 11,
  exported_at: '2026-01-30T07:08:09.000Z',
  app_version: '1.0.0',
  tables: { ...empty(), ...tables },
});
const plan = (have: Partial<Rows>, tables: Record<string, backup.WireRow[]>) =>
  backup.planReplace({ have: { ...empty(), ...have }, file: file(tables) });

/** The rows an account has after a replacement. */
function applied(have: Rows, r: backup.Replacement): Rows {
  const out = empty();
  for (const t of SYNC_TABLES) {
    const key = syncKeyColumn(t);
    const rows = new Map(have[t].map((row) => [row[key], row]));
    for (const d of r.deletes) if (d.table === t) rows.delete(d.id);
    for (const u of r.upserts) if (u.table === t) rows.set(u.row[key], u.row);
    out[t] = [...rows.values()];
  }
  return out;
}

const weight = (id: string, more: backup.WireRow = {}): backup.WireRow => ({
  id,
  local_date: '2026-01-01',
  weight_kg: 80,
  source: 'manual',
  health_uuid: null,
  created_at: '2026-01-01T08:00:00.000Z',
  ...more,
});
const food = (id: string, more: backup.WireRow = {}): backup.WireRow => ({
  id,
  name: 'Soup',
  brand: null,
  barcode: null,
  serving_qty: 100,
  serving_unit: 'g',
  kcal_per_serving: 50,
  protein_g: 1,
  carb_g: 2,
  fat_g: 3,
  fiber_g: null,
  saturated_fat_g: null,
  trans_fat_g: null,
  cholesterol_mg: null,
  sodium_mg: null,
  sugar_g: null,
  source: 'custom',
  is_favorite: 0,
  ...more,
});

describe('the old app’s backup', () => {
  /** What syncs of the rows the old app has after restoring it. */
  const synced = Object.fromEntries(
    SYNC_TABLES.map((t) => [
      t,
      oldRows[t]!.filter((r) =>
        t === 'foods'
          ? (USER_FOOD_SOURCES as readonly unknown[]).includes(r.source)
          : t !== 'app_meta' || (SYNCED_META_KEYS as readonly unknown[]).includes(r.key),
      ),
    ]),
  ) as unknown as Rows;

  it('reads as it was written, gzip or not', () => {
    const read = backup.readBackup(oldFile);
    expect(read).toEqual({
      schema_version: backup.BACKUP_SCHEMA,
      exported_at: '2026-01-30T07:08:09.000Z',
      app_version: '1.0.0',
      tables: oldRows,
    });
    expect(backup.readBackup(gunzipSync(fixture('old-app.json.gz')).toString())).toEqual(read);
  });

  it('gives an empty account exactly its rows', () => {
    const r = backup.planReplace({ have: empty(), file: backup.readBackup(oldFile) });
    // The columns the old app doesn't have come as null.
    const newer: Partial<Record<string, object>> = {
      foods: { archived: null, nutrients: null },
      recipes: { archived: null },
    };
    expect(applied(empty(), r)).toEqual(
      Object.fromEntries(SYNC_TABLES.map((t) => [t, synced[t].map((row) => ({ ...newer[t], ...row }))])),
    );
    expect(r.deletes).toEqual([]);
    expect(r.unreadable).toEqual([]);
    expect(r.counts).toEqual(Object.fromEntries(SYNC_TABLES.map((t) => [t, synced[t].length])));
    for (const t of SYNC_TABLES) expect(synced[t].length, t).toBeGreaterThan(0);
  });

  it('gives a changed account exactly its rows, and the same account nothing', () => {
    const changed: Rows = {
      ...synced,
      log_entries: synced.log_entries.slice(3).map((e, i) => (i === 0 ? { ...e, kcal: 1 } : e)),
      weight_entries: [...synced.weight_entries, weight('made-since')],
    };
    const r = backup.planReplace({ have: changed, file: backup.readBackup(oldFile) });
    expect(r.upserts).toHaveLength(4);
    expect(r.deletes).toEqual([{ table: 'weight_entries', id: 'made-since' }]);
    const after = applied(changed, r);
    const byId = (rows: backup.WireRow[]) => [...rows].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
    for (const t of SYNC_TABLES) expect(byId(after[t]), t).toEqual(byId(synced[t]));

    // As a sync gives them back: the server keeps 15 digits.
    const rounded = Object.fromEntries(
      SYNC_TABLES.map((t) => [
        t,
        synced[t].map((row) =>
          Object.fromEntries(
            Object.entries(row).map(([c, v]) => [c, typeof v === 'number' ? Number(v.toPrecision(15)) : v]),
          ),
        ),
      ]),
    ) as Rows;
    expect(rounded).not.toEqual(synced);
    expect(backup.planReplace({ have: rounded, file: backup.readBackup(oldFile) }).upserts).toEqual([]);

    const again = backup.planReplace({ have: synced, file: backup.readBackup(oldFile) });
    expect([again.upserts, again.deletes]).toEqual([[], []]);
  });

  it('gives the phone INDB’s foods and the stars on reference foods', () => {
    const r = backup.planReplace({ have: empty(), file: backup.readBackup(oldFile) });
    expect(r.stars).toEqual(['usda-1', 'indb-1']);
    expect(r.indb.map((f) => f.id)).toEqual(['indb-1', 'indb-2']);
    const { is_favorite: _, ...columns } = oldRows.foods!.find((f) => f.id === 'indb-1')!;
    expect(r.indb[0]).toEqual(columns);
  });
});

describe('readBackup', () => {
  const code = (json: string) => {
    try {
      backup.readBackup(json);
    } catch (e) {
      if (e instanceof backup.BackupError) return e.code;
      throw e;
    }
    return 'read';
  };
  const text = (change: Record<string, unknown>) => JSON.stringify({ ...file({}), ...change });

  it('reads what backupJson writes', () => {
    const b = file({ weight_entries: [weight('w1')] });
    expect(backup.readBackup(backup.backupJson(b))).toEqual(b);
  });

  it('reads a time with microseconds, as the old app writes it', () => {
    expect(code(text({ exported_at: '2026-01-30T07:08:09.123456Z' }))).toBe('read');
  });

  it('refuses what isn’t a backup', () => {
    for (const t of [
      '',
      'hello',
      '[]',
      'null',
      '{"hello":1}',
      '{"schema_version":11,"tables":[]}',
      '{"tables":{}}',
    ])
      expect(code(t), t).toBe('not-a-backup');
  });

  it('refuses one from schema 10 or 12, saying which', () => {
    expect(code(text({ schema_version: 10 }))).toBe('older');
    // Whatever tables it has.
    expect(code(text({ schema_version: 12, tables: { new_table: [] } }))).toBe('newer');
  });

  it('refuses one that’s cut short', () => {
    expect(code(oldFile.slice(0, -100))).toBe('damaged');
  });

  it('refuses unknown tables', () => {
    expect(code(text({ tables: { ...empty(), other: [] } }))).toBe('damaged');
    expect(code(text({ tables: JSON.parse('{"__proto__":[]}') }))).toBe('damaged');
  });

  it('refuses a missing synced table, which would read as everything in it deleted', () => {
    const { log_entries: _, ...rest } = empty();
    expect(code(text({ tables: rest }))).toBe('damaged');
  });

  it('refuses rows that aren’t rows, the same id twice, and a date that isn’t one', () => {
    expect(code(text({ tables: { ...empty(), foods: {} } }))).toBe('damaged');
    expect(code(text({ tables: { ...empty(), foods: [1] } }))).toBe('damaged');
    expect(code(text({ tables: { ...empty(), weight_entries: [weight('a'), weight('a')] } }))).toBe(
      'damaged',
    );
    expect(code(text({ exported_at: 'yesterday' }))).toBe('damaged');
  });
});

describe('sameRow', () => {
  it('takes a missing column for null, and a number the server rounded for the same', () => {
    expect(backup.sameRow({ id: 'a', x: null }, { id: 'a' })).toBe(true);
    expect(backup.sameRow({ kg: 81.36608426583676 }, { kg: 81.3660842658368 })).toBe(true);
    expect(backup.sameRow({ kg: -81.36608426583676 }, { kg: -81.3660842658368 })).toBe(true);
  });

  it.each([
    [{ kg: 81.3 }, { kg: 81.300001 }],
    [{ kg: 0 }, { kg: 0.000001 }],
    [{ kg: 0 }, { kg: null }],
    [{ note: '1' }, { note: 1 }],
    [{ id: 'a' }, { id: 'a', note: 'x' }],
  ])('tells %j from %j', (a, b) => {
    expect(backup.sameRow(a, b)).toBe(false);
    expect(backup.sameRow(b, a)).toBe(false);
  });
});

describe('planReplace', () => {
  it('deletes a synced table’s rows that aren’t in the file', () => {
    const r = plan({ weight_entries: [weight('a'), weight('b')] }, { weight_entries: [weight('a')] });
    expect(r.deletes).toEqual([{ table: 'weight_entries', id: 'b' }]);
    expect(r.upserts).toEqual([]);
  });

  it('drops unknown columns and ignores phone-only tables', () => {
    const r = plan(
      {},
      {
        weight_entries: [weight('a', { mood: 'good' })],
        engine_state_table: [{ id: 'engine' }],
        progress_photos: [{ id: 'p' }],
        sync_outbox: [{ seq: 1 }],
        sync_control: [{ id: 1 }],
      },
    );
    expect(r.upserts).toEqual([{ table: 'weight_entries', row: weight('a') }]);
    expect(r.unreadable).toEqual([]);
  });

  it('takes only the account’s settings from app_meta', () => {
    const r = plan(
      { app_meta: [{ key: 'insights_range', value: 'x' }] },
      {
        app_meta: [
          { key: 'targets_update_dow', value: '2' },
          { key: 'backup_provider', value: 'local' },
        ],
      },
    );
    expect(r.upserts).toEqual([{ table: 'app_meta', row: { key: 'targets_update_dow', value: '2' } }]);
    expect(r.deletes).toEqual([{ table: 'app_meta', id: 'insights_range' }]);
    expect(r.counts.app_meta).toBe(1);
  });

  it('keeps the account’s value of a column the file doesn’t have', () => {
    const own = food('f', { archived: 1, nutrients: '{"iron":2}' });
    expect(plan({ foods: [own] }, { foods: [food('f')] }).upserts).toEqual([]);
    expect(plan({ foods: [own] }, { foods: [food('f', { name: 'Stew' })] }).upserts).toEqual([
      { table: 'foods', row: { ...own, name: 'Stew' } },
    ]);
    // One it has counts, null too.
    expect(plan({ foods: [own] }, { foods: [food('f', { archived: 0, nutrients: null })] }).upserts).toEqual([
      { table: 'foods', row: food('f', { archived: 0, nutrients: null }) },
    ]);
  });

  it('says null for a column the file is too old for when the account has no such row: the server may keep a deleted one', () => {
    const { archived: _a, nutrients: _n, ...old } = food('f');
    expect(plan({}, { foods: [old] }).upserts).toEqual([
      { table: 'foods', row: { ...old, archived: null, nutrients: null } },
    ]);
  });

  it('doesn’t write a row again for an optional column that’s null in one and absent in the other', () => {
    expect(
      plan({ foods: [food('f', { archived: null, nutrients: null })] }, { foods: [food('f')] }).upserts,
    ).toEqual([]);
    expect(plan({ foods: [food('f')] }, { foods: [food('f', { archived: null })] }).upserts).toEqual([]);
  });

  it('counts a row the wire schema refuses, and neither writes it nor deletes the stored one', () => {
    const { weight_kg: _, ...noWeight } = weight('c', { source: 'import' });
    const r = plan(
      { weight_entries: [weight('a'), weight('c'), weight('d')] },
      {
        weight_entries: [weight('a', { weight_kg: -1 }), weight('b', { local_date: '2026-02-30' }), noWeight],
      },
    );
    expect(r.unreadable).toEqual([{ table: 'weight_entries', count: 3 }]);
    expect(r.upserts).toEqual([]);
    expect(r.deletes).toEqual([{ table: 'weight_entries', id: 'd' }]);
    expect(r.counts.weight_entries).toBe(0);
  });

  it('counts a food of unknown source, or an INDB one with a wrong number, as unreadable', () => {
    const r = plan(
      { foods: [food('f')] },
      { foods: [food('f', { source: 'other' }), food('i', { source: 'indb', fat_g: 'much' })] },
    );
    expect(r.unreadable).toEqual([{ table: 'foods', count: 2 }]);
    expect([r.upserts, r.deletes, r.indb]).toEqual([[], [], []]);
  });

  it('leaves USDA’s foods alone, but for their stars', () => {
    const r = plan(
      {},
      { foods: [food('u1', { source: 'usda', is_favorite: 1 }), food('u2', { source: 'usda' })] },
    );
    expect(r).toMatchObject({ upserts: [], deletes: [], unreadable: [], indb: [], stars: ['u1'] });
    expect(r.counts.foods).toBe(0);
  });
});
