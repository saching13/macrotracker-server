import type { Also, LocalWrite, WireRow } from '@macrotracker/mobile-core/sync';
import { type backup, SYNC_TABLES, type SyncTable } from '@macrotracker/shared';
import { getTableColumns, sql } from 'drizzle-orm';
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
 * account `r` was planned from. `also` changes phone-only tables with it.
 */
export async function replaceAll(
  data: MacroData,
  r: backup.Replacement,
  version: number,
  also?: Also,
): Promise<void> {
  checkSynced(data);
  if (data.version(REPLACED) !== version) throw new Error('Your account changed. Try again.');
  // They're sent in this order: if that stops halfway, the other devices have too much for a while, never too little.
  const writes: LocalWrite<SyncTable>[] = [
    ...r.upserts.map(({ table, row }) => ({ table, op: 'upsert' as const, row })),
    ...r.deletes.map(({ table, id }) => ({ table, op: 'delete' as const, id })),
  ];
  await data.write(writes, (tx) => {
    // Those the file doesn't have stay: entries on this phone may still need their names.
    // One query for all of them: Drizzle takes longer to build one than SQLite to run it.
    const values = Object.fromEntries(FOOD_COLUMNS.map((c) => [c, sql.placeholder(c)])) as never;
    const put = tx
      .insert(reference_foods)
      .values(values)
      .onConflictDoUpdate({ target: reference_foods.id, set: values })
      .prepare();
    for (const food of r.indb) put.run(Object.fromEntries(FOOD_COLUMNS.map((c) => [c, food[c] ?? null])));
    tx.delete(reference_stars).run();
    for (const food_id of r.stars) tx.insert(reference_stars).values({ food_id }).run();
    also?.(tx);
  });
  data.changed(['reference_foods', 'reference_stars']);
}
