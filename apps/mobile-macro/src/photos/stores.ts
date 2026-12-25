import { type HeldWork, SqliteStore, type SyncDb, type Tx } from '@macrotracker/mobile-core/sync';
import {
  photoUploadsHeld,
  queueImages,
  UPLOADS_KEY,
  type UploadItem,
} from '@macrotracker/mobile-photos/core';
import { deviceFiles } from '@macrotracker/mobile-photos/files.device';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'expo-crypto';
import { openMacroDb } from '../db/client';
import { sync_state } from '../db/schema';
import { deletePref, readPref, writePref } from '../prefs/prefs';
import { openPhotosDb } from './db/client';
import {
  device_kv,
  fit_progress_photos,
  sync_outbox,
  sync_rejected,
  sync_state as photo_sync_state,
} from './db/schema';
import { photoDomain } from './domain';

/*
 * The phone's two databases: the diary's, and the photos', whose rows belong
 * to another sync domain. The diary's decides whose the phone is, and the two
 * can't change in one transaction, so:
 *
 * - What another account would replace counts the photos that aren't on the
 *   server (`photosHeld.count`), so that's asked about, or refused.
 * - The transaction that clears the diary also notes in it that the photos
 *   are to go (`photos_clearing`). From then on nobody gets them, and they're
 *   cleared once their sync and uploads have stopped (provider.tsx), so
 *   nothing still under way is left behind, or when the app next starts. The
 *   note goes last, so a clear cut short is done again.
 * - Photos are shown, synced and uploaded only for the account that has the
 *   diary, and written only then: so photos with an account always have a
 *   diary with one.
 */

let macro: SyncDb | null = null;
let photos: SyncDb | null = null;

const NOT_OPEN =
  'The photos on this phone couldn’t be opened, so the app can’t tell whether they’re on your server.';

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clearing = () => macro !== null && readPref(macro, 'photos_clearing') === true;

/**
 * Opens both, finishes a clear the app was stopped in, and returns the
 * diary's. That opens without the photos' if it must.
 */
export async function openStores(): Promise<SyncDb> {
  photos = null;
  const diary = (macro = await openMacroDb());
  try {
    photos = await openPhotosDb();
    if (clearing()) await clearPhotos();
    else queueUnsent(photos);
  } catch (e) {
    console.warn('photos:', messageOf(e));
  }
  return diary;
}

/** The photos whose image is on this phone. */
const here = (tx: Tx | SyncDb) =>
  tx
    .select({
      id: fit_progress_photos.id,
      blob_sha256: fit_progress_photos.blob_sha256,
      content_type: fit_progress_photos.content_type,
    })
    .from(fit_progress_photos)
    .all()
    .filter((r) => deviceFiles.has(r.blob_sha256));

/** The upload queue, for the photos' sync. */
export const photoUploads: HeldWork = photoUploadsHeld(device_kv, here);

/** A photo's image is queued after its row is written: the app may have been killed in between. */
function queueUnsent(db: SyncDb): void {
  db.transaction((tx) => {
    const unsent = new Set(
      tx
        .select({ id: sync_outbox.row_id })
        .from(sync_outbox)
        .all()
        .map((r) => r.id),
    );
    if (unsent.size > 0) {
      queueImages(
        tx,
        device_kv,
        here(tx).filter((r) => unsent.has(r.id)),
      );
    }
  });
}

/** The photos' database. Throws when it couldn't be opened. */
export function photosDb(): SyncDb {
  if (!photos) throw new Error(NOT_OPEN);
  return photos;
}

const accountOf = (db: SyncDb, table: typeof sync_state | typeof photo_sync_state): string | null =>
  db.select({ id: table.account_id }).from(table).where(eq(table.id, 1)).get()?.id ?? null;

/** The account the photos belong to; null when it's nobody's yet. */
export const photosOwner = (): string | null => accountOf(photosDb(), photo_sync_state);

/** Photos that aren't on the server. */
export interface HeldPhotos {
  /** To be sent: the photo, or a change to it. */
  waiting: number;
  /** The server refused the image. */
  failed: number;
}

/** Each photo once, whether its row, its image or both have yet to be sent. */
export function heldPhotos(db: SyncDb): HeldPhotos {
  const rows = db.select({ row: sync_outbox.row }).from(sync_outbox).all();
  const saved = db.select().from(device_kv).where(eq(device_kv.key, UPLOADS_KEY)).get()?.value;
  const items = (saved as { items?: UploadItem[] } | undefined)?.items ?? [];
  const failed = new Set(items.flatMap((i) => (i.error ? [i.sha256] : [])));
  const hashes = rows.map(({ row }) => row?.blob_sha256 as string | undefined);
  return {
    waiting:
      hashes.filter((sha) => sha === undefined || !failed.has(sha)).length +
      items.filter((i) => !i.error && !hashes.includes(i.sha256)).length,
    failed: failed.size,
  };
}

/** Every photo on this phone that isn't on the server, whoever's it is; those to be cleared aren't anyone's. */
export function unsyncedPhotos(): number {
  const db = photosDb();
  if (clearing()) return 0;
  const { waiting, failed } = heldPhotos(db);
  return waiting + failed;
}

/** The photos as work the diary's sync must not lose. */
export const photosHeld: HeldWork = {
  count: unsyncedPhotos,
  clear: (tx) => writePref(tx, 'photos_clearing', true),
};

/**
 * `ready`: this account's, or nobody's yet. `clear`: another's, and to be
 * cleared (`clearPhotos`). `loading`: the diary isn't this account's yet.
 * `other-account`: it's another's, or the photos are, and not all of them are
 * on its server. `error`: they can't be read, so they stay as they are.
 */
export type PhotoStanding = 'loading' | 'ready' | 'clear' | 'other-account' | 'error';

export function photoStanding(accountId: string): PhotoStanding {
  if (!macro) return 'loading';
  try {
    const owner = photosOwner();
    const diary = accountOf(macro, sync_state);
    if (diary !== accountId) return diary === null ? 'loading' : 'other-account';
    if (clearing()) return 'clear';
    if (owner === null || owner === accountId) return 'ready';
    // The diary changed hands without the note, which the app never does: only what's on a server goes.
    return unsyncedPhotos() === 0 ? 'clear' : 'other-account';
  } catch {
    return 'error';
  }
}

/**
 * Photos copied from the old app that go with a clear weren't deleted by
 * anyone, so they can be copied again: only the ids of deleted ones are kept.
 * Before the rows go, so that a clear cut short comes to the same.
 */
function forgetMoved(db: SyncDb): void {
  const moved = macro && readPref(macro, 'moved_photos');
  if (!macro || !moved) return;
  const here = new Set(
    [
      ...db.select({ id: fit_progress_photos.id }).from(fit_progress_photos).all(),
      ...db.select({ id: sync_rejected.row_id }).from(sync_rejected).all(),
    ].map((r) => r.id),
  );
  writePref(
    macro,
    'moved_photos',
    moved.filter((id) => !here.has(id)),
  );
}

/** Clears the photos' rows, sync and uploads. The images go once no row names them. */
export async function clearPhotos(): Promise<void> {
  const db = photosDb();
  // Photos whose account can't be read are never cleared.
  photosOwner();
  forgetMoved(db);
  await new SqliteStore(db, photoDomain, { uuid: randomUUID, held: photoUploads }).reset();
  if (macro) deletePref(macro, 'photos_clearing');
}
