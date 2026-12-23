import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { count, eq, getTableColumns, sql } from 'drizzle-orm';
import { readPref, writePref } from '../prefs/prefs';
import { reference_foods } from './schema';

/*
 * Copies the bundled USDA foods into `reference_foods`: on the first run, and
 * again when an update of the app brings another file. In batches, with a
 * pause after each, so the screens stay quick meanwhile. The file's version is
 * saved in the last transaction, so a copy cut short starts over next time;
 * copying a row again changes nothing. INDB's foods and the stars are left alone.
 */

export interface ReferenceFile {
  /** A SQLite file with a `foods` table. */
  path: string;
  /** Its manifest's sha256. */
  version: string;
  rows: number;
}

const COLUMNS = sql.join(
  Object.keys(getTableColumns(reference_foods)).map((c) => sql.identifier(c)),
  sql`, `,
);
const BATCH = 500;
const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Whether `reference_foods` already holds this version of the file. */
export const hasReferenceFoods = (db: SyncDb, version: string) => readPref(db, 'usda_version') === version;

export async function copyReferenceFoods(
  db: SyncDb,
  file: ReferenceFile,
  pause: () => Promise<void> = nextTick,
): Promise<void> {
  detach(db); // left attached if the last try couldn't let go of it
  db.run(sql`attach database ${file.path} as bundled`);
  try {
    // Attaching a missing file makes an empty one: then this throws, and nothing was changed.
    // (`all` reads to the end; a half-read query would keep the file from being detached.)
    const [total] = db.all<{ n: number }>(sql`select count(*) as n from bundled.foods`);
    if (total?.n !== file.rows) throw new Error('The bundled foods file is incomplete');
    for (let offset = 0; offset < file.rows; offset += BATCH) {
      db.run(
        sql`insert or replace into reference_foods (${COLUMNS})
            select ${COLUMNS} from bundled.foods order by id limit ${BATCH} offset ${offset}`,
      );
      await pause();
    }
    db.transaction((tx) => {
      tx.run(
        sql`delete from reference_foods where source = 'usda' and id not in (select id from bundled.foods)`,
      );
      const have = tx
        .select({ n: count() })
        .from(reference_foods)
        .where(eq(reference_foods.source, 'usda'))
        .get()?.n;
      if (have !== file.rows) throw new Error('The foods weren’t all copied');
      writePref(tx, 'usda_version', file.version);
    });
  } finally {
    detach(db);
  }
}

/** Best effort: failing to let go of the file must not hide what happened to the copy. */
function detach(db: SyncDb): void {
  try {
    db.run(sql`detach database bundled`);
  } catch {
    // Not attached, or still in use.
  }
}
