import type { LocalWrite, WireRow } from '@macrotracker/mobile-core/sync';
import { type backup, SYNC_TABLES, type SyncTable } from '@macrotracker/shared';
import { getTableColumns } from 'drizzle-orm';
import { macroTables, reference_foods, reference_stars } from '../db/schema';
import type { LocalTable, MacroData } from './macro-data';
import { checkSynced } from './plan-actions';

/* Replacing the account's data with a file's, and what's on this phone only with it. */

const REPLACED: readonly LocalTable[] = [...SYNC_TABLES, 'reference_foods', 'reference_stars'];

export interface Account {
  /** Every synced row. */
  rows: Record<SyncTable, WireRow[]>;
  /** For `replaceAll`, which stops if anything has changed since. */
  version: number;
}

export const readAccount = (data: MacroData): Account => ({
  rows: Object.fromEntries(
    SYNC_TABLES.map((t) => [t, data.db.select().from(macroTables[t]).all() as WireRow[]]),
  ) as Record<SyncTable, WireRow[]>,
  version: data.version(REPLACED),
});

const FOOD_COLUMNS = Object.keys(getTableColumns(reference_foods));

/**
 * Makes the account what `r` says, all of it or nothing: the synced rows and
 * the stars on reference foods. The file's Indian recipes are added. `version` is that of the
 * account `r` was planned from.
 */
export async function replaceAll(data: MacroData, r: backup.Replacement, version: number): Promise<void> {
  checkSynced(data);
  if (data.version(REPLACED) !== version) throw new Error('Your account changed. Try again.');
  const writes: LocalWrite<SyncTable>[] = [
    ...r.deletes.map(({ table, id }) => ({ table, op: 'delete' as const, id })),
    ...r.upserts.map(({ table, row }) => ({ table, op: 'upsert' as const, row })),
  ];
  await data.write(writes, (tx) => {
    // Those the file doesn't have stay: entries on this phone may still need their names.
    for (const food of r.indb) {
      const row = Object.fromEntries(FOOD_COLUMNS.map((c) => [c, food[c] ?? null]));
      tx.insert(reference_foods)
        .values(row as typeof reference_foods.$inferInsert)
        .onConflictDoUpdate({ target: reference_foods.id, set: row })
        .run();
    }
    tx.delete(reference_stars).run();
    for (const food_id of r.stars) tx.insert(reference_stars).values({ food_id }).run();
  });
  data.changed(['reference_foods', 'reference_stars']);
}
