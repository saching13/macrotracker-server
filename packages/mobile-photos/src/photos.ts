import { PHOTO_POSES, type PhotoPose, fitnessRowSchemas, isStatDate } from '@macrotracker/shared';
import { shortDate } from './dates';
import type { PhotoRow, PhotoWrite } from './types';

const schema = fitnessRowSchemas.fit_progress_photos;

/*
 * Progress photos on the phone: the pure parts (grid, before/after pairs,
 * the slider's math, the rows to write). The image bytes live in local files
 * keyed by their sha256 (files.ts); the synced row names that hash.
 */

export { PHOTO_POSES, type PhotoPose };

export const POSE_LABEL: Record<PhotoPose, string> = {
  front: 'Front',
  side: 'Side',
  back: 'Back',
  other: 'Other',
};

/** Photos are resized on the phone so their long edge is at most this. */
export const MAX_EDGE = 2048;
/** JPEG quality of the re-encode. */
export const JPEG_QUALITY = 0.85;

/**
 * The size to resize to so the long edge is at most `max`, keeping the
 * aspect ratio; null when the image is already small enough (it's still
 * re-encoded).
 */
export function resizeTarget(
  width: number,
  height: number,
  max = MAX_EDGE,
): { width: number } | { height: number } | null {
  if (width <= max && height <= max) return null;
  return width >= height ? { width: max } : { height: max };
}

/** Newest first: by date, then by id (stable). */
export function byNewest(a: PhotoRow, b: PhotoRow): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

export interface PhotoDay {
  date: string;
  /** In pose order (front, side, back, other). */
  photos: PhotoRow[];
}

/** The grid: one section per date, newest first, optionally only one pose. */
export function photoDays(rows: readonly PhotoRow[], pose: PhotoPose | null = null): PhotoDay[] {
  const days = new Map<string, PhotoRow[]>();
  for (const r of [...rows].sort(byNewest)) {
    if (pose && r.pose !== pose) continue;
    const list = days.get(r.date) ?? [];
    list.push(r);
    days.set(r.date, list);
  }
  const order = (p: PhotoPose) => PHOTO_POSES.indexOf(p);
  return [...days].map(([date, photos]) => ({
    date,
    photos: photos.sort((a, b) => order(a.pose) - order(b.pose) || (a.id < b.id ? -1 : 1)),
  }));
}

/**
 * What a screen reader calls each photo: "Front photo, Dec 1", with the year
 * when it isn't this one, and "Front photo 1 of 2" when a day has more of a pose.
 */
export function photoNames(rows: readonly PhotoRow[], today: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const { date, photos } of photoDays(rows)) {
    for (const r of photos) {
      const alike = photos.filter((x) => x.pose === r.pose);
      const pose = r.pose === 'other' ? 'Photo' : `${POSE_LABEL[r.pose]} photo`;
      const number = alike.length > 1 ? ` ${alike.indexOf(r) + 1} of ${alike.length}` : '';
      names.set(r.id, `${pose}${number}, ${shortDate(date, today)}`);
    }
  }
  return names;
}

/** The oldest and newest photo of each pose that has at least two, in pose order. */
export function posePairs(
  rows: readonly PhotoRow[],
): { pose: PhotoPose; before: PhotoRow; after: PhotoRow }[] {
  const sorted = [...rows].sort(byNewest);
  return PHOTO_POSES.flatMap((pose) => {
    const same = sorted.filter((r) => r.pose === pose);
    return same.length < 2 ? [] : [{ pose, before: same.at(-1)!, after: same[0]! }];
  });
}

/**
 * The ids to compare: the two asked for while at least one of them is there
 * (the screen says the other was deleted), one photo's default pair when only
 * that one was asked for, else the first pose's oldest and newest. Null when
 * no pose has two photos.
 */
export function startPair(
  rows: readonly PhotoRow[],
  before?: string,
  after?: string,
): { before: string; after: string } | null {
  const there = [before, after].filter((id) => rows.some((r) => r.id === id));
  if (before && after && before !== after && there.length > 0) return { before, after };
  const pair = (there[0] ? defaultPair(rows, there[0]) : null) ?? posePairs(rows)[0];
  return pair ? { before: pair.before.id, after: pair.after.id } : null;
}

/**
 * The default before/after pair for a photo: the oldest photo of the same
 * pose as "before" and this one as "after" (or, when it is the oldest, the
 * newest as "after"). Null when it's the only photo of its pose.
 */
export function defaultPair(
  rows: readonly PhotoRow[],
  id: string,
): { before: PhotoRow; after: PhotoRow } | null {
  const photo = rows.find((r) => r.id === id);
  if (!photo) return null;
  const same = rows.filter((r) => r.pose === photo.pose).sort(byNewest);
  if (same.length < 2) return null;
  const oldest = same.at(-1)!;
  if (oldest.id !== photo.id) return { before: oldest, after: photo };
  return { before: photo, after: same[0]! };
}

/** The photos to choose the other side of a comparison from: the same pose first, newest first. */
export function compareChoices(rows: readonly PhotoRow[], pose: PhotoPose): PhotoRow[] {
  const sorted = [...rows].sort(byNewest);
  return [...sorted.filter((r) => r.pose === pose), ...sorted.filter((r) => r.pose !== pose)];
}

/**
 * The "before" photo for a date, such as a month ago: of the photos of the
 * same pose taken no later than `after`, the one nearest to the date (the
 * earlier of two as near). Never `after` itself; null when there's no other.
 */
export function presetBefore(rows: readonly PhotoRow[], after: PhotoRow, from: string): PhotoRow | null {
  return nearest(
    rows.filter((r) => r.id !== after.id && r.pose === after.pose && r.date <= after.date),
    from,
  );
}

/** The photo nearest to a date: the earlier of two as near. */
function nearest(rows: readonly PhotoRow[], date: string): PhotoRow | null {
  const away = (r: PhotoRow) => Math.abs(Date.parse(r.date) - Date.parse(date));
  let best: PhotoRow | null = null;
  // Newest first, so an earlier one as near replaces a later one.
  for (const r of [...rows].sort(byNewest)) {
    if (!best || away(r) <= away(best)) best = r;
  }
  return best;
}

/**
 * The two photos of a pose to show for two dates: the nearest to each, and
 * always two, the earlier first. Null when the pose doesn't have two.
 */
export function datesPair(
  rows: readonly PhotoRow[],
  pose: PhotoPose,
  days: { before: string; after: string },
): { before: PhotoRow; after: PhotoRow } | null {
  const same = rows.filter((r) => r.pose === pose).sort(byNewest);
  // The oldest is left out, so there's one to go before it.
  const after = nearest(same.slice(0, -1), days.after);
  const before = after && presetBefore(same, after, days.before);
  return before && { before, after };
}

/** Older first: whichever of two photos was taken first is "before". Two of one day stay as given. */
export function ordered(a: PhotoRow, b: PhotoRow): { before: PhotoRow; after: PhotoRow } {
  return a.date <= b.date ? { before: a, after: b } : { before: b, after: a };
}

// ── the before/after slider ──

/** The divider's position (0 = all "after", 1 = all "before") for a touch at `x` in a frame `width` wide. */
export function splitAt(x: number, width: number): number {
  if (!(width > 0) || !Number.isFinite(x)) return 0.5;
  return Math.min(1, Math.max(0, x / width));
}

/** The divider moved by `step` (accessibility increment/decrement), kept within 0…1. */
export function nudge(split: number, step: number): number {
  return Math.min(1, Math.max(0, Math.round((split + step) * 100) / 100));
}

/**
 * The frame both photos are fitted into ("contain"): the largest box of the
 * first photo's aspect ratio that fits `width` × `maxHeight`.
 */
export function frameSize(
  photo: { width: number; height: number },
  width: number,
  maxHeight: number,
): { width: number; height: number } {
  if (!(width > 0) || !(photo.width > 0) || !(photo.height > 0)) return { width: 0, height: 0 };
  const h = (width * photo.height) / photo.width;
  if (h <= maxHeight) return { width, height: Math.round(h) };
  return { width: Math.round((maxHeight * photo.width) / photo.height), height: maxHeight };
}

// ── rows ──

export interface PhotoInput {
  date: string;
  pose: PhotoPose;
  note: string;
}

/** Throws a message for the form when the date or note won't do. */
export function checkInput(input: PhotoInput): void {
  if (!schema.shape.date.safeParse(input.date).success || !isStatDate(input.date)) {
    throw new Error('Enter a date as YYYY-MM-DD');
  }
  if (input.note.trim().length > 1000) throw new Error('The note is too long (1,000 characters at most)');
}

/** The row for a stored photo: validated like the server will. */
export function photoRow(
  id: string,
  input: PhotoInput,
  image: { sha256: string; width: number; height: number; content_type: PhotoRow['content_type'] },
): PhotoRow {
  checkInput(input);
  const note = input.note.trim();
  const parsed = schema.safeParse({
    id,
    date: input.date,
    pose: input.pose,
    blob_sha256: image.sha256,
    width: image.width,
    height: image.height,
    content_type: image.content_type,
    note: note === '' ? null : note,
  });
  if (!parsed.success)
    throw new Error('This photo can’t be saved: ' + (parsed.error.issues[0]?.message ?? 'invalid'));
  return parsed.data;
}

/** Changing a photo's date, pose or note (the image stays). */
export function editWrites(row: PhotoRow, input: PhotoInput): PhotoWrite[] {
  const next = photoRow(row.id, input, {
    sha256: row.blob_sha256,
    width: row.width,
    height: row.height,
    content_type: row.content_type,
  });
  return [{ table: 'fit_progress_photos', op: 'upsert', row: { ...next } }];
}

/**
 * Deleting a photo: its row (a tombstone that syncs; the server sweeps the
 * image), and its local file unless another photo row names the same bytes.
 */
export function deletePlan(
  rows: readonly PhotoRow[],
  id: string,
): { writes: PhotoWrite[]; orphaned: string | null } {
  const row = rows.find((r) => r.id === id);
  if (!row) return { writes: [], orphaned: null };
  const shared = rows.some((r) => r.id !== id && r.blob_sha256 === row.blob_sha256);
  return {
    writes: [{ table: 'fit_progress_photos', op: 'delete', id }],
    orphaned: shared ? null : row.blob_sha256,
  };
}
