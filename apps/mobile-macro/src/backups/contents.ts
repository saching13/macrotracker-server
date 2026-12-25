import type { WireRow } from '@macrotracker/mobile-core/sync';
import { backup, SYNC_TABLES, syncKeyColumn, type SyncTable } from '@macrotracker/shared';
import type { MacroData } from '../data/macro-data';
import { type Account, readAccount } from '../data/replace';
import { reference_foods, reference_stars } from '../db/schema';

/*
 * What a backup holds, in the old app's form: the account's rows and, among
 * its foods, the phone's reference foods with their stars. Nothing about the
 * sign-in, the server or what waits to sync.
 */

/** The account, and the stars that only this phone has. */
export interface Here extends Account {
  /** Ids of starred reference foods, sorted. */
  stars: string[];
}

export const readHere = (data: MacroData): Here => ({
  ...readAccount(data),
  stars: data.db
    .select()
    .from(reference_stars)
    .all()
    .map((s) => s.food_id)
    .sort(),
});

interface Made {
  at: Date;
  appVersion: string;
}

const file = (
  here: Here,
  reference: readonly WireRow[],
  settings: readonly string[],
  { at, appVersion }: Made,
): backup.Backup => ({
  schema_version: backup.BACKUP_SCHEMA,
  exported_at: at.toISOString(),
  app_version: appVersion,
  tables: {
    ...here.rows,
    foods: [...here.rows.foods, ...reference],
    app_meta: [...here.rows.app_meta, ...settings.map((key) => ({ key, value: 'true' }))],
    // The old app works its own out again.
    engine_state_table: [],
  },
});

const referenceFoods = (data: MacroData, stars: readonly string[]): WireRow[] => {
  const starred = new Set(stars);
  return data.db
    .select()
    .from(reference_foods)
    .orderBy(reference_foods.id)
    .all()
    .map((f) => ({ ...f, is_favorite: starred.has(f.id) ? 1 : 0 }));
};

/**
 * For a file the person keeps, which the old app can restore too: with all
 * the USDA foods, since that app then takes them from the file.
 */
export function exportOf(data: MacroData, here: Here, made: Made): backup.Backup {
  // USDA's nutrients are half the size, and neither app reads them from here.
  const foods = referenceFoods(data, here.stars).map(({ nutrients, ...f }) =>
    f.source === 'usda' ? f : { ...f, nutrients },
  );
  const indb = foods.some((f) => f.source === 'indb');
  return file(here, foods, indb ? ['usda_imported', 'indb_enabled'] : ['usda_imported'], made);
}

/** For this app only (undo.ts): what's needed to come back to `here`, and of USDA's foods just the stars. */
export function copyOf(data: MacroData, here: Here, made: Made): backup.Backup {
  const indb = referenceFoods(data, here.stars).filter((f) => f.source === 'indb');
  const theirs = new Set(indb.map((f) => f.id));
  const stars = here.stars.filter((id) => !theirs.has(id));
  return file(
    here,
    [...indb, ...stars.map((id) => ({ id, source: 'usda', is_favorite: 1 }))],
    ['indb_enabled'],
    made,
  );
}

/**
 * A file as an import takes it. With Indian recipes switched off in the old
 * app, its INDB foods come only where the diary or a recipe needs their name.
 */
export function wanted(b: backup.Backup): backup.Backup {
  const rows = (table: SyncTable) => b.tables[table] ?? [];
  if (rows('app_meta').some((m) => m.key === 'indb_enabled' && m.value === 'true')) return b;
  const used = new Set([...rows('log_entries'), ...rows('recipe_items')].map((r) => r.food_id));
  const foods = rows('foods')
    .filter((f) => f.source !== 'indb' || used.has(f.id))
    .map((f) => (f.source === 'indb' ? { ...f, is_favorite: 0 } : f));
  return { ...b, tables: { ...b.tables, foods } };
}

const keyed = (rows: readonly WireRow[], key: string) => new Map(rows.map((r) => [r[key], r]));

/** How many rows are only in one of the two, or not the same in both. */
export function rowsChanged(before: Account['rows'], after: Account['rows']): number {
  let n = 0;
  for (const table of SYNC_TABLES) {
    const key = syncKeyColumn(table);
    const old = keyed(before[table], key);
    for (const [id, row] of keyed(after[table], key)) {
      const was = old.get(id);
      if (!was || !backup.sameRow(was, row)) n++;
      old.delete(id);
    }
    n += old.size;
  }
  return n;
}
