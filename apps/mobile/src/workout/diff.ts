import type { FitnessTable } from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';

/*
 * Editors (a past workout, a routine) change a copy of the rows in memory and
 * save the difference: an upsert for each row that is new or changed, a
 * delete for each row that's gone. Rows nobody touched aren't written, so
 * they keep their sync stamps and another phone's later edit to them still
 * wins.
 */

const same = (a: unknown, b: unknown) =>
  a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** The two rows hold the same values (absent and null differ). */
export function sameRow(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (!same(a[k], b[k])) return false;
  return true;
}

/** Writes that turn `before` into `after` (rows by id). */
export function diffRows<R extends { id: string }>(
  table: FitnessTable,
  before: readonly R[],
  after: readonly R[],
): { upserts: LocalWrite[]; deletes: LocalWrite[] } {
  const was = new Map(before.map((r) => [r.id, r]));
  const now = new Set(after.map((r) => r.id));
  const upserts: LocalWrite[] = [];
  for (const r of after) {
    const old = was.get(r.id);
    if (!old || !sameRow(old as Record<string, unknown>, r as Record<string, unknown>)) {
      upserts.push({ table, op: 'upsert', row: { ...r } });
    }
  }
  const deletes = before
    .filter((r) => !now.has(r.id))
    .map((r): LocalWrite => ({ table, op: 'delete', id: r.id }));
  return { upserts, deletes };
}
