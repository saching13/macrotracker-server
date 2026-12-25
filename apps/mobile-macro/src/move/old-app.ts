import type { SyncDb, WireRow } from '@macrotracker/mobile-core/sync';
import { PHOTO_POSES, type PhotoPose, USER_FOOD_SOURCES } from '@macrotracker/shared';
import { sql } from 'drizzle-orm';
import type { reference_foods } from '../db/schema';
import { type ComparedTable, COMPARED_TABLES, type OldSyncState, rowKey } from './compare';
import { MoveProblem } from './problem';

/*
 * Reading the old app's database (the copy of it). Its tables and rules are
 * the Flutter app's `lib/core/db` at schema 11; tests build it from that app's
 * own SQL (fixtures/old-app/schema.sql).
 */

/** Drift's `schemaVersion`, in `user_version`. */
export const OLD_SCHEMA = 11;

type ReferenceFood = typeof reference_foods.$inferInsert;

/** Where the old app stands with a server (its `sync_control` row). */
export interface OldAccount {
  /**
   * `off`: not connected, or not anymore. `bootstrap`: its data still has to
   * be uploaded. `replace`: its data is to be replaced by the account's.
   */
  phase: 'off' | 'bootstrap' | 'replace' | 'ready';
  /** Whose data it is; kept after disconnecting. Null: never connected. */
  accountId: string | null;
  serverId: string | null;
  serverUrl: string | null;
  email: string | null;
  lastError: string | null;
  /** Changes the server refused, which the old app then dropped. */
  rejected: number;
}

/** What only the old phone's database has. */
export interface PhoneOnly {
  /** Indian recipes are switched on there. */
  indbOn: boolean;
  /** Its INDB foods; none when switched off. */
  indbFoods: ReferenceFood[];
  /** Starred reference foods: USDA's, and INDB's when switched on. */
  stars: string[];
  /** INDB foods that the diary or a recipe uses, while they're switched off. */
  indbLeftOut: number;
}

/** A progress photo: its image is a file in `progress_photos/`, and it never syncs. */
export interface OldPhoto {
  id: string;
  date: string;
  /** Its `view`; `other` for one this app doesn't know. */
  pose: PhotoPose;
  /** From the database: only to be looked up among the folder's files. */
  fileName: string;
}

export interface OldApp {
  account: OldAccount;
  sync: OldSyncState;
  rows: Record<ComparedTable, WireRow[]>;
  /** Names of the foods its diary uses, reference foods too. */
  foodNames: Map<string, string>;
  phoneOnly: PhoneOnly;
  /** Newest first. */
  photos: OldPhoto[];
  /** The poses it takes; null when nobody chose. */
  poses: PhotoPose[] | null;
}

const NEEDED = [...COMPARED_TABLES, 'progress_photos', 'app_meta', 'sync_control', 'sync_outbox'];

/** Throws a MoveProblem unless this is the old app's database, whole, at the schema this app knows. */
export function checkOldDatabase(db: SyncDb): void {
  let tables: Set<string>;
  let version: number;
  try {
    tables = new Set(
      db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table'`).map((t) => t.name),
    );
    version = db.all<{ user_version: number }>(sql`pragma user_version`)[0]!.user_version;
  } catch {
    throw damaged();
  }
  if (!['foods', 'log_entries', 'app_meta'].every((t) => tables.has(t))) {
    throw new MoveProblem(
      'This Isn’t the Old App’s Data',
      'The file in this folder belongs to something else. Choose the MacroTracker folder in On My iPhone.',
    );
  }
  if (version < OLD_SCHEMA) {
    throw new MoveProblem(
      'The Old App Is Out of Date',
      `Its data is in an older form (version ${version}, and this app reads ${OLD_SCHEMA}). Update the old app, open it once, close it, then choose the folder again.`,
    );
  }
  if (version > OLD_SCHEMA) {
    throw new MoveProblem(
      'The Old App Is Newer Than This One',
      `Its data is in a newer form (version ${version}, and this app reads ${OLD_SCHEMA}). Update this app, then try again.`,
    );
  }
  let whole = NEEDED.every((t) => tables.has(t));
  try {
    const [first] = db.all<{ integrity_check: string }>(sql`pragma integrity_check(1)`);
    whole &&= first?.integrity_check === 'ok';
  } catch {
    whole = false;
  }
  if (!whole) throw damaged();
}

const damaged = () =>
  new MoveProblem(
    'The Old App’s Data Couldn’t Be Read',
    'The file is damaged, or was copied while it was being written. Open the old app, check that your diary is there, close it, then choose the folder again.',
  );

/** Everything the move needs, read into memory so the copy can go at once. */
export function readOldApp(db: SyncDb): OldApp {
  checkOldDatabase(db);
  try {
    return read(db);
  } catch {
    throw damaged();
  }
}

function read(db: SyncDb): OldApp {
  const control = db.all<{
    phase: OldAccount['phase'];
    server_url: string | null;
    account_id: string | null;
    server_id: string | null;
    email: string | null;
    cursor: number;
    last_error: string | null;
    rejected: number;
  }>(sql`select * from sync_control where id = 1`)[0]!;
  const connected = control.phase !== 'off';
  const pending = db.all<{ tbl: string; row_id: string }>(sql`select distinct tbl, row_id from sync_outbox`);
  const mine = sql.join(
    USER_FOOD_SOURCES.map((s) => sql`${s}`),
    sql`, `,
  );
  const rows = Object.fromEntries(
    COMPARED_TABLES.map((t) => [
      t,
      db.all<WireRow>(
        t === 'foods'
          ? sql`select * from foods where source in (${mine})`
          : sql`select * from ${sql.identifier(t)}`,
      ),
    ]),
  ) as Record<ComparedTable, WireRow[]>;
  return {
    account: {
      phase: control.phase,
      accountId: control.account_id,
      serverId: control.server_id,
      serverUrl: control.server_url,
      email: control.email,
      lastError: control.last_error,
      rejected: control.rejected,
    },
    sync: {
      pending: new Set(pending.map((p) => rowKey(p.tbl, p.row_id))),
      // Disconnecting sets the cursor to 0 and forgets what was waiting: then neither says anything.
      cursor: connected ? control.cursor : null,
      uploading: control.phase === 'bootstrap',
    },
    rows,
    foodNames: new Map(
      db
        .all<{ id: string; name: string }>(
          sql`select id, name from foods where id in (select food_id from log_entries)`,
        )
        .map((f) => [f.id, f.name]),
    ),
    phoneOnly: readPhoneOnly(db),
    photos: readPhotos(db),
    poses: readPoses(db),
  };
}

const isPose = (v: unknown): v is PhotoPose => PHOTO_POSES.includes(v as PhotoPose);

const readPhotos = (db: SyncDb): OldPhoto[] =>
  db
    .all<{ id: string; local_date: string; view: string; file_name: string }>(
      sql`select id, local_date, view, file_name from progress_photos order by local_date desc, view, id`,
    )
    .map((p) => ({
      id: p.id,
      date: p.local_date,
      pose: isPose(p.view) ? p.view : 'other',
      fileName: p.file_name,
    }));

function readPoses(db: SyncDb): PhotoPose[] | null {
  const raw = db.all<{ value: string }>(sql`select value from app_meta where key = 'body_photo_views'`)[0]
    ?.value;
  try {
    const views: unknown = JSON.parse(raw ?? 'null');
    return Array.isArray(views) ? views.filter(isPose) : null;
  } catch {
    return null;
  }
}

function readPhoneOnly(db: SyncDb): PhoneOnly {
  const indbOn =
    db.all<{ value: string }>(sql`select value from app_meta where key = 'indb_enabled'`)[0]?.value ===
    'true';
  const starred = (source: string) =>
    db
      .all<{ id: string }>(sql`select id from foods where source = ${source} and is_favorite = 1 order by id`)
      .map((f) => f.id);
  return {
    indbOn,
    indbFoods: indbOn
      ? db.all<ReferenceFood>(
          sql`select id, name, brand, barcode, serving_qty, serving_unit, kcal_per_serving, protein_g, carb_g,
                fat_g, fiber_g, saturated_fat_g, trans_fat_g, cholesterol_mg, sodium_mg, sugar_g, source
              from foods where source = 'indb' order by id`,
        )
      : [],
    stars: [...starred('usda'), ...(indbOn ? starred('indb') : [])],
    indbLeftOut: indbOn
      ? 0
      : db.all<{ n: number }>(
          sql`select count(*) as n from foods where source = 'indb' and (
                id in (select food_id from log_entries) or id in (select food_id from recipe_items))`,
        )[0]!.n,
  };
}
