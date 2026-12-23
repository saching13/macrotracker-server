import type { WireRow } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';

/*
 * What differs between the old app's rows and this account's, row by row.
 * Pure: rows in, differences out. Nothing here is ever written: the old app's
 * own sync brings its changes over.
 */

export const COMPARED_TABLES = [
  'log_entries',
  'foods',
  'food_servings',
  'recipes',
  'recipe_items',
  'goals',
  'programs',
  'targets',
  'weight_entries',
] as const satisfies readonly SyncTable[];
export type ComparedTable = (typeof COMPARED_TABLES)[number];
export type Rows = Record<ComparedTable, readonly WireRow[]>;

/** A thing the person knows: a food's servings and a recipe's ingredients are part of it. */
export const KINDS = ['diary', 'foods', 'recipes', 'goals', 'programs', 'targets', 'weights'] as const;
export type Kind = (typeof KINDS)[number];

const PARTS: Record<Kind, { table: ComparedTable; parts?: { table: ComparedTable; of: string } }> = {
  diary: { table: 'log_entries' },
  foods: { table: 'foods', parts: { table: 'food_servings', of: 'food_id' } },
  recipes: { table: 'recipes', parts: { table: 'recipe_items', of: 'recipe_id' } },
  goals: { table: 'goals' },
  programs: { table: 'programs' },
  targets: { table: 'targets' },
  weights: { table: 'weight_entries' },
};

export const rowKey = (table: string, id: string) => `${table}/${id}`;

/** What the old app's sync state says about its rows. */
export interface OldSyncState {
  /** Rows (`rowKey`) with changes, deletes too, waiting in its outbox. */
  pending: ReadonlySet<string>;
  /** The server rev it has seen; null when it isn't connected, so nothing can be told. */
  cursor: number | null;
  /** It hasn't finished its first upload: any of its rows may still be on their way. */
  uploading: boolean;
}

/**
 * Why a difference is there. `waiting`: the old app still has to send it.
 * `behind`: the account changed since the old app last synced. `unknown`:
 * neither, so another sync alone may not settle it.
 */
export type Cause = 'waiting' | 'behind' | 'unknown';

export interface Difference {
  kind: Kind;
  id: string;
  /** Where it is: only in the old app, only in the account, or in both but not the same. */
  where: 'old' | 'here' | 'both';
  cause: Cause;
  old: WireRow | null;
  here: WireRow | null;
  /** For `both`: the columns that differ, and `parts` for servings or ingredients. */
  fields: string[];
}

export interface Comparison {
  differences: Difference[];
  /** How many of each kind the account has. */
  counts: Record<Kind, number>;
}

/**
 * `revs`: the server rev each row was last received at here, deleted ones
 * too (`sync_row_revs`), by `rowKey`.
 */
export function compareRows(
  old: Rows,
  here: Rows,
  sync: OldSyncState,
  revs: ReadonlyMap<string, number>,
): Comparison {
  const differences: Difference[] = [];
  const counts = {} as Record<Kind, number>;
  for (const kind of KINDS) {
    const a = things(kind, old);
    const b = things(kind, here);
    counts[kind] = [...b.values()].filter((t) => t.row).length;
    for (const id of new Set([...a.keys(), ...b.keys()])) {
      const x = a.get(id);
      const y = b.get(id);
      const where = !y || (x?.row && !y.row) ? 'old' : !x || (y.row && !x.row) ? 'here' : 'both';
      const fields = where === 'both' ? changed(x!, y!) : [];
      if (where === 'both' && fields.length === 0) continue;
      const keys = [...new Set([rowKey(PARTS[kind].table, id), ...(x?.keys ?? []), ...(y?.keys ?? [])])];
      const cause = causeOf(keys, where, sync, revs);
      differences.push({ kind, id, where, cause, old: x?.row ?? null, here: y?.row ?? null, fields });
    }
  }
  return { differences, counts };
}

interface Thing {
  /** Null for parts whose food or recipe isn't there. */
  row: WireRow | null;
  parts: WireRow[];
  /** The `rowKey`s of its parts. */
  keys: string[];
}

function things(kind: Kind, rows: Rows): Map<string, Thing> {
  const { table, parts } = PARTS[kind];
  const out = new Map<string, Thing>();
  for (const row of rows[table]) out.set(String(row.id), { row, parts: [], keys: [] });
  if (!parts) return out;
  for (const part of rows[parts.table]) {
    const id = String(part[parts.of]);
    const thing = out.get(id) ?? { row: null, parts: [], keys: [] };
    out.set(id, thing);
    thing.parts.push(part);
    thing.keys.push(rowKey(parts.table, String(part.id)));
  }
  return out;
}

function causeOf(
  keys: readonly string[],
  where: Difference['where'],
  sync: OldSyncState,
  revs: ReadonlyMap<string, number>,
): Cause {
  if (sync.cursor === null) return 'unknown';
  const seen = sync.cursor;
  if (keys.some((k) => sync.pending.has(k))) return 'waiting';
  if (keys.some((k) => (revs.get(k) ?? 0) > seen)) return 'behind';
  return sync.uploading && where !== 'here' ? 'waiting' : 'unknown';
}

/**
 * Not shown to anyone and no reason to worry them: which Apple Health record
 * an entry was sent as. (A new row for the same serving or ingredient has
 * another id; that's no difference either, so parts are compared without it.)
 */
const HIDDEN = new Set(['health_uuid']);

function changed(old: Thing, here: Thing): string[] {
  // The old app's columns: the ones added since (`archived`, `nutrients`) it doesn't know.
  const fields =
    old.row && here.row
      ? Object.keys(old.row).filter((c) => !HIDDEN.has(c) && !same(old.row![c], here.row![c]))
      : [];
  return sameParts(old.parts, here.parts) ? fields : [...fields, 'parts'];
}

function sameParts(old: readonly WireRow[], here: readonly WireRow[]): boolean {
  if (old.length !== here.length) return false;
  const left = [...here];
  return old.every((p) => {
    const at = left.findIndex((q) => Object.keys(p).every((c) => c === 'id' || same(p[c], q[c])));
    if (at === -1) return false;
    left.splice(at, 1);
    return true;
  });
}

function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  return (a ?? null) === (b ?? null);
}
