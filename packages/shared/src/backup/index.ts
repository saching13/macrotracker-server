// The Flutter app's backup file (once unzipped and decrypted), and what
// replacing an account's data with one changes. Pure. fixtures/switch holds a
// file that app wrote and its rows after restoring it; test/backup.test.ts
// must reproduce them.
import { z } from 'zod';
import {
  SYNC_TABLES,
  SYNCED_META_KEYS,
  syncKeyColumn,
  syncRowSchemas,
  type SyncTable,
} from '../sync/rows.js';

/** The app's database schema whose files this reads and writes. */
export const BACKUP_SCHEMA = 11;

export type WireRow = Record<string, unknown>;

export interface Backup {
  schema_version: number;
  /** ISO time. */
  exported_at: string;
  app_version: string | null;
  /** Rows as the app's database stores them. */
  tables: Record<string, WireRow[]>;
}

export type BackupProblem = 'not-a-backup' | 'older' | 'newer' | 'damaged';

export class BackupError extends Error {
  override name = 'BackupError';
  constructor(readonly code: BackupProblem) {
    super(`can't read the backup: ${code}`);
  }
}

/** The app's other tables: the phone's own, so an import ignores them. */
const PHONE_TABLES = ['engine_state_table', 'progress_photos', 'sync_outbox', 'sync_control'];
const KNOWN_TABLES: ReadonlySet<string> = new Set([...SYNC_TABLES, ...PHONE_TABLES]);

/** Dart writes microseconds, which not every `Date.parse` reads. */
const time = z.iso.datetime({ offset: true, local: true });

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Throws a BackupError for anything that isn't a whole backup of this schema. */
export function readBackup(json: string): Backup {
  const file = parse(json);
  if (!isObject(file) || !isObject(file.tables) || !Number.isInteger(file.schema_version)) {
    throw new BackupError('not-a-backup');
  }
  const version = file.schema_version as number;
  if (version !== BACKUP_SCHEMA) throw new BackupError(version < BACKUP_SCHEMA ? 'older' : 'newer');
  const { tables, exported_at, app_version } = file;
  if (typeof exported_at !== 'string' || !time.safeParse(exported_at).success) {
    throw new BackupError('damaged');
  }
  for (const [name, rows] of Object.entries(tables)) {
    if (!KNOWN_TABLES.has(name) || !Array.isArray(rows) || !rows.every(isObject)) {
      throw new BackupError('damaged');
    }
  }
  for (const table of SYNC_TABLES) {
    // The app always writes every table: a missing one must not read as one whose rows were all deleted.
    if (!Object.hasOwn(tables, table)) throw new BackupError('damaged');
    const key = syncKeyColumn(table);
    const ids = (tables[table] as WireRow[]).map((r) => r[key]).filter((id) => id !== undefined);
    if (new Set(ids).size !== ids.length) throw new BackupError('damaged');
  }
  return {
    schema_version: version,
    exported_at,
    app_version: typeof app_version === 'string' ? app_version : null,
    tables: tables as Record<string, WireRow[]>,
  };
}

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    // Cut short, it still starts as a backup does.
    throw new BackupError(/^\s*\{\s*"schema_version"/.test(json) ? 'damaged' : 'not-a-backup');
  }
}

export const backupJson = (b: Backup): string =>
  JSON.stringify({
    schema_version: b.schema_version,
    exported_at: b.exported_at,
    app_version: b.app_version,
    tables: b.tables,
  });

export interface ReplaceInput {
  /** The account's rows now, all of them. */
  have: Record<SyncTable, readonly WireRow[]>;
  file: Backup;
}

/** What turns the account's data into the file's, and what the phone keeps for itself. */
export interface Replacement {
  /** New and changed rows, whole. */
  upserts: { table: SyncTable; row: WireRow }[];
  deletes: { table: SyncTable; id: string }[];
  /** Rows the server would refuse. They aren't written, and the account's version of them stays. */
  unreadable: { table: string; count: number }[];
  /** INDB's foods, for the phone's reference foods. */
  indb: WireRow[];
  /** Ids of the starred reference foods, USDA's and INDB's. */
  stars: string[];
  /** Rows the file has for the account, without the unreadable ones. */
  counts: Record<SyncTable, number>;
}

const REFERENCE_SOURCES: readonly unknown[] = ['usda', 'indb'];
const indbFood = syncRowSchemas.foods
  .extend({ source: z.literal('indb') })
  .omit({ is_favorite: true, archived: true });

/** Whether a row of the file belongs to the account; the rest is the phone's. */
const isSynced = (table: SyncTable, row: WireRow): boolean =>
  table === 'foods'
    ? !REFERENCE_SOURCES.includes(row.source)
    : table !== 'app_meta' ||
      typeof row.key !== 'string' ||
      (SYNCED_META_KEYS as readonly string[]).includes(row.key);

/** A missing column is null. The server keeps 15 digits of a number, the phone all 17. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= 1e-13 * Math.max(Math.abs(a), Math.abs(b));
  }
  return (a ?? null) === (b ?? null);
}

/** Whether two versions of a row say the same. */
export const sameRow = (a: WireRow, b: WireRow): boolean =>
  Object.keys({ ...a, ...b }).every((c) => sameValue(a[c], b[c]));

export function planReplace({ have, file }: ReplaceInput): Replacement {
  const out: Replacement = {
    upserts: [],
    deletes: [],
    unreadable: [],
    indb: [],
    stars: [],
    counts: Object.fromEntries(SYNC_TABLES.map((t) => [t, 0])) as Record<SyncTable, number>,
  };
  for (const table of SYNC_TABLES) {
    const schema: z.ZodObject = syncRowSchemas[table];
    const columns = Object.entries(schema.shape);
    const optional = columns.filter(([, c]) => c.safeParse(undefined).success).map(([name]) => name);
    const key = syncKeyColumn(table);
    const stored = new Map(have[table].map((row) => [row[key], row]));
    const kept = new Set<unknown>();
    let unreadable = 0;
    for (const row of file.tables[table] ?? []) {
      if (!isSynced(table, row)) {
        if (table === 'foods' && !takeReference(row, out)) unreadable++;
        continue;
      }
      const before = stored.get(row[key]);
      kept.add(row[key]);
      const whole = { ...row };
      // An older app's file doesn't have the newer columns. Without a row here, null: the server
      // may still have a deleted one, and keeps what it isn't told.
      for (const c of optional) {
        if (!Object.hasOwn(row, c) && before?.[c] !== undefined) whole[c] = before[c];
        else if (!before) whole[c] ??= null;
      }
      const parsed = schema.safeParse(whole);
      if (!parsed.success) {
        unreadable++;
        continue;
      }
      out.counts[table]++;
      const next: WireRow = parsed.data;
      const same = before && columns.every(([c]) => sameValue(before[c], next[c]));
      if (!same) out.upserts.push({ table, row: next });
    }
    for (const id of stored.keys()) {
      if (!kept.has(id)) out.deletes.push({ table, id: String(id) });
    }
    if (unreadable > 0) out.unreadable.push({ table, count: unreadable });
  }
  return out;
}

/** Takes a reference food's star, and all of an INDB one. False when it can't be read. */
function takeReference(row: WireRow, out: Replacement): boolean {
  if (row.source === 'indb') {
    const food = indbFood.safeParse(row);
    if (!food.success) return false;
    out.indb.push(food.data);
  }
  if (row.is_favorite === 1 && typeof row.id === 'string') out.stars.push(row.id);
  return true;
}
