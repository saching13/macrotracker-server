import type { Directory, File } from 'expo-file-system';
import {
  deviceFiles,
  deviceSha256,
  type PhotoRow,
  photoRow,
  type Photos,
  type UploadItem,
} from '@macrotracker/mobile-photos';
import { type PhotoPose, stripPhotoMetadata } from '@macrotracker/shared';
import { eq } from 'drizzle-orm';
import type { MacroData } from '../data/macro-data';
import { OFFERED_POSES } from '../photos/poses';
import { fit_progress_photos, sync_outbox, sync_rejected, sync_row_revs } from '../photos/db/schema';
import { photosDb } from '../photos/stores';
import { readPref, writePref } from '../prefs/prefs';
import type { OldPhoto } from './old-app';
import { freeSpace, oldPhotoFiles } from './old-files';
import { MoveProblem } from './problem';

/*
 * The old app's progress photos, whose only copy is in that app's folder: it
 * is only read, one photo at a time, each when it's copied.
 *
 * A photo counts as copied once its row is here and its image reads back as
 * it was written. Only then is its id kept (`moved_photos`), so a run that was
 * cut short is picked up by the next one, and a photo deleted here since
 * isn't brought back.
 *
 * Errors never carry a photo's hash, note or file: neither do the logs.
 */

/** Why a photo can't be copied. */
export type NotCopiedReason = 'missing' | 'unreadable' | 'damaged' | 'invalid' | 'different';

export interface NotCopied {
  photo: OldPhoto;
  reason: NotCopiedReason;
}

export interface PhotoToCopy {
  photo: OldPhoto;
  file: File;
  size: number;
}

export interface PhotoPlan {
  toCopy: PhotoToCopy[];
  notCopied: NotCopied[];
  /** In the account already, image and all. */
  here: number;
  /** Copied before or in the account, and deleted since: they stay deleted. */
  deletedSince: number;
  /** Copied in this visit. */
  copied: number;
}

const TABLE = 'fit_progress_photos';

const rowOf = (id: string): PhotoRow | null =>
  (photosDb().select().from(fit_progress_photos).where(eq(fit_progress_photos.id, id)).get() as
    PhotoRow | undefined) ?? null;

/** Photos with no row here that were deleted, on this phone or another, rather than never here. */
function deletedPhotos(data: MacroData): (id: string) => boolean {
  const db = photosDb();
  // The server's versions of rows, and deletes it doesn't have yet.
  const known = new Set(
    [
      ...db.select().from(sync_row_revs).where(eq(sync_row_revs.tbl, TABLE)).all(),
      ...db.select().from(sync_outbox).where(eq(sync_outbox.tbl, TABLE)).all(),
    ].map((r) => r.row_id),
  );
  // The server refused these, which took them off this phone: nobody deleted them.
  const refused = new Set(
    db
      .select({ id: sync_rejected.row_id })
      .from(sync_rejected)
      .where(eq(sync_rejected.tbl, TABLE))
      .all()
      .map((r) => r.id),
  );
  const moved = new Set(readPref(data.db, 'moved_photos') ?? []);
  return (id) => known.has(id) || (moved.has(id) && !refused.has(id));
}

/** Keeps the ids of photos that are here for good, so a delete from now on is one. */
function remember(data: MacroData, ids: readonly string[]): void {
  const before = readPref(data.db, 'moved_photos') ?? [];
  const all = [...new Set([...before, ...ids])];
  if (all.length > before.length) writePref(data.db, 'moved_photos', all);
}

/** Whether this phone has the image, whole. */
async function stored(sha256: string): Promise<boolean> {
  const bytes = await deviceFiles.read(sha256);
  return bytes !== null && (await deviceSha256(bytes)) === sha256;
}

/**
 * What copying would do. Needs the account's photo rows to be up to date: a
 * photo there under its old id stays as it is, and only its image is brought
 * when neither this phone nor the server has it.
 */
export async function planPhotos(
  data: MacroData,
  folder: Directory,
  old: readonly OldPhoto[],
  photos: Photos,
): Promise<PhotoPlan> {
  const plan: PhotoPlan = { toCopy: [], notCopied: [], here: 0, deletedSince: 0, copied: 0 };
  if (old.length === 0) return plan;
  const files = oldPhotoFiles(folder);
  const deleted = deletedPhotos(data);
  const moved = new Set(readPref(data.db, 'moved_photos') ?? []);
  const found: string[] = [];
  for (const photo of old) {
    const row = rowOf(photo.id);
    if (!row && deleted(photo.id)) {
      plan.deletedSince++;
      continue;
    }
    if (row && (await imageHere(row, moved.has(photo.id), photos))) {
      plan.here++;
      found.push(photo.id);
      continue;
    }
    const file = files.get(photo.fileName);
    if (file) plan.toCopy.push({ photo, file, size: sizeOf(file) });
    // Its image is with whichever phone added it; the old app has nothing to add.
    else if (row) plan.here++;
    else plan.notCopied.push({ photo, reason: 'missing' });
  }
  remember(data, found);
  return plan;
}

/** Whether a photo in the account has its image here, or gets it from the server now. */
async function imageHere(row: PhotoRow, known: boolean, photos: Photos): Promise<boolean> {
  const sha = row.blob_sha256;
  if (deviceFiles.has(sha)) {
    if (known) return true;
    if (await stored(sha)) {
      // Perhaps from a copy cut short before its upload was queued. The server takes an image twice.
      await queue(photos, row);
      return true;
    }
    deviceFiles.remove(sha);
  }
  return (await photos.cache.load(sha)).kind === 'local';
}

const queue = async (photos: Photos, { blob_sha256, content_type }: PhotoRow) => {
  const waiting: UploadItem['sha256'][] = [...photos.uploads.getSnapshot().queued];
  if (!waiting.includes(blob_sha256)) await photos.uploads.enqueue(blob_sha256, content_type);
};

function sizeOf(file: File): number {
  try {
    return file.size;
  } catch {
    return 0;
  }
}

export interface CopyPhotosOptions {
  data: MacroData;
  plan: PhotoPlan;
  /** The signed-in account's photos; null once they aren't, or the screen was closed: then it stops. */
  photos: () => Photos | null;
  /** The plan as it is after each photo, and how many are done with. */
  onProgress: (plan: PhotoPlan, done: number) => void;
}

/** Copies what the plan lists, one photo at a time. Throws a MoveProblem when the rest can't be copied now. */
export async function copyPhotos({ data, plan, photos, onProgress }: CopyPhotosOptions): Promise<void> {
  let now = plan;
  let done = 0;
  for (const next of plan.toCopy) {
    const into = photos();
    if (!into) return;
    checkSpace(next.size, now.copied);
    let result: Awaited<ReturnType<typeof copyOne>>;
    try {
      result = await copyOne(data, next, into);
    } catch {
      // What went wrong may name the photo's row: it's not passed on.
      throw stopped(now.copied);
    }
    now = { ...now, toCopy: now.toCopy.filter((p) => p !== next) };
    if (result === 'copied') now.copied++;
    else if (result === 'deleted') now.deletedSince++;
    else now.notCopied = [...now.notCopied, { photo: next.photo, reason: result }];
    onProgress(now, ++done);
  }
}

async function copyOne(
  data: MacroData,
  { photo, file }: PhotoToCopy,
  photos: Photos,
): Promise<'copied' | 'deleted' | NotCopiedReason> {
  let bytes: Uint8Array;
  try {
    bytes = await file.bytes();
  } catch {
    return 'unreadable';
  }
  let clean: ReturnType<typeof stripPhotoMetadata>;
  try {
    clean = stripPhotoMetadata(bytes);
  } catch {
    return 'damaged';
  }
  const sha256 = await deviceSha256(clean.bytes);
  const input = { date: photo.date, pose: photo.pose, note: '' };
  try {
    photoRow(photo.id, input, { ...clean, sha256 });
  } catch {
    return 'invalid';
  }
  // As it is now: another phone may have moved or deleted it meanwhile.
  const row = rowOf(photo.id);
  if (!row && deletedPhotos(data)(photo.id)) return 'deleted';
  if (row && row.blob_sha256 !== sha256) return 'different';

  // A bad file under this name, from before, would be kept as it is.
  if (deviceFiles.has(sha256) && !(await stored(sha256))) deviceFiles.remove(sha256);
  if (row) {
    // Only its image is missing. The row may have been changed since: it stays.
    if (!deviceFiles.has(sha256)) await deviceFiles.write(sha256, clean.bytes);
  } else {
    await photos.addImage(clean.bytes, input, photo.id);
  }
  if (!(await stored(sha256))) {
    // The next run finds the row without an image, and brings it again.
    deviceFiles.remove(sha256);
    throw new Error('not stored');
  }
  const saved = rowOf(photo.id);
  if (saved?.blob_sha256 !== sha256) throw new Error('not stored');
  // Adding it only logs a failure to queue its upload: without one it doesn't count as copied.
  await queue(photos, saved);
  remember(data, [photo.id]);
  return 'copied';
}

const sofar = (copied: number) =>
  copied === 0 ? 'None are copied yet' : copied === 1 ? '1 photo is copied' : `${copied} photos are copied`;

function checkSpace(size: number, copied: number): void {
  const free = freeSpace();
  // Some to spare: a phone that's full can't save anything else either.
  const needed = size * 2 + 20_000_000;
  if (free === null || free >= needed) return;
  throw new MoveProblem(
    'Not Enough Space',
    `${sofar(copied)}. The next one needs about ${Math.ceil(needed / 1_000_000)} MB free on this iPhone. Make some room, then tap Copy Photos again to go on with the rest. Keep the old app: the others are only there.`,
  );
}

const stopped = (copied: number) =>
  new MoveProblem(
    'Copying Photos Stopped',
    `${sofar(copied)}. The next one couldn’t be saved. Check that this iPhone has some free space, then tap Copy Photos again to go on with the rest. Keep the old app: the others are only there.`,
  );

/** The poses the old app took, for new photos here, unless someone chose here. Returns them when they were set. */
export function copyPoses(data: MacroData, poses: readonly PhotoPose[] | null): readonly PhotoPose[] | null {
  if (poses === null || readPref(data.db, 'photo_poses') !== null) return null;
  const chosen = OFFERED_POSES.filter((p) => poses.includes(p));
  if (chosen.length === 0 || chosen.length === OFFERED_POSES.length) return null;
  writePref(data.db, 'photo_poses', chosen);
  data.changed(['prefs']);
  return chosen;
}
