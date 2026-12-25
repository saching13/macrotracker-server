import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { drizzle } from 'drizzle-orm/expo-sqlite/driver';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { openDatabaseSync } from 'expo-sqlite';
import { Platform } from 'react-native';
import { MoveProblem } from './problem';

/*
 * The old app's files. Its folder is only ever read: its database is copied
 * into this app's cache folder, and only the copy is opened. The copy lives
 * for as long as it's being read; one left by an app that was killed is
 * deleted at the next start (app/_layout.tsx).
 */

const DATABASE = 'macro_tracker.sqlite';
/**
 * What SQLite may keep beside a database: the newest changes (`-wal`), or how
 * to undo a write that was cut short (`-journal`). SQLite uses them when it
 * opens the copy, as it would have in the old app.
 */
const FILES = [DATABASE, `${DATABASE}-wal`, `${DATABASE}-journal`];

/** Only an iPhone lets one app open another's folder. */
export const canReadOldApp = Platform.OS === 'ios';

const copies = () => new Directory(Paths.cache, 'move-from-old-app');

/** Deletes what a move left behind. Never throws: the next start tries again. */
export function deleteOldCopies(): void {
  if (!canReadOldApp) return;
  try {
    const all = copies();
    if (all.exists) all.delete();
  } catch (e) {
    console.warn('old app’s copy:', e instanceof Error ? e.message : e);
  }
}

/** The folder the person picks; null when none was opened. iOS says the same for Cancel and for a folder it won't open. */
export async function pickOldFolder(): Promise<Directory | null> {
  try {
    return await Directory.pickDirectoryAsync();
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === 'ERR_FILE_PICKING_CANCELLED') return null;
    throw noAccess();
  }
}

/**
 * The old app's photo files, by name. A photo is only ever looked up here: its
 * name comes from a database, so no path is made of it.
 */
export function oldPhotoFiles(folder: Directory): Map<string, File> {
  try {
    const photos = folder
      .list()
      .find((f): f is Directory => f instanceof Directory && f.name === 'progress_photos');
    const files = (photos?.list() ?? []).filter((f): f is File => f instanceof File);
    return new Map(files.map((f) => [f.name, f]));
  } catch {
    throw noAccess();
  }
}

/** Bytes free on this iPhone; null when it doesn't say. */
export const freeSpace = (): number | null => (Paths.availableDiskSpace as number | null | undefined) ?? null;

/** Copies the old app's database out of `folder`, hands the open copy to `read`, and deletes it whatever happens. */
export async function readOldCopy<R>(folder: Directory, read: (db: SyncDb) => R): Promise<R> {
  deleteOldCopies();
  // A folder of its own: a leftover `-wal` must never end up beside another copy.
  const into = new Directory(copies(), randomUUID());
  try {
    await copyDatabase(folder, into);
    const path = decodeURIComponent(into.uri.replace(/^file:\/\//, '')).replace(/\/+$/, '');
    const client = openDatabaseSync(DATABASE, { useNewConnection: true }, path);
    try {
      return read(drizzle(client));
    } finally {
      client.closeSync();
    }
  } finally {
    deleteOldCopies();
  }
}

const noAccess = () =>
  new MoveProblem(
    'The Folder Couldn’t Be Read',
    'iOS didn’t let this app read it. Choose the folder again. If that doesn’t help, restart the iPhone and try once more.',
  );

async function copyDatabase(folder: Directory, into: Directory): Promise<void> {
  let names: string[];
  try {
    names = folder.list().map((f) => f.name);
  } catch {
    throw noAccess();
  }
  if (!names.includes(DATABASE)) {
    throw new MoveProblem(
      'This Isn’t the Old App’s Folder',
      'The old app’s data isn’t in it. In Files, go to Browse › On My iPhone, open the MacroTracker folder itself, and tap Open.',
    );
  }
  const before = found(folder);
  const bytes = before.reduce((sum, f) => sum + f.size, 0);
  const free = freeSpace();
  // Twice: SQLite may write as much again while it brings the copy up to date.
  const needed = bytes * 2 + 20_000_000;
  if (free !== null && free < needed) {
    throw new MoveProblem(
      'Not Enough Space',
      `This needs about ${Math.ceil(needed / 1_000_000)} MB free on this iPhone for a moment. Make some room, then choose the folder again.`,
    );
  }
  try {
    into.create({ intermediates: true });
    for (const f of before) await f.copy(new File(into, f.name));
  } catch {
    throw new MoveProblem(
      'The Old App’s Data Couldn’t Be Copied',
      'Nothing was changed. Check that this iPhone has some free space, then choose the folder again.',
    );
  }
  if (stamp(found(folder)) !== stamp(before)) {
    throw new MoveProblem(
      'The Old App Is Still Open',
      'It saved something while its data was being copied. Close it (swipe it away in the app switcher), then choose the folder again.',
    );
  }
}

const found = (
  folder: Directory,
): { name: string; size: number; time: number | null; copy: File['copy'] }[] =>
  FILES.map((name) => new File(folder, name))
    .filter((f) => f.exists)
    .map((f) => ({ name: f.name, size: f.size, time: f.modificationTime, copy: (to, o) => f.copy(to, o) }));

const stamp = (files: ReturnType<typeof found>) =>
  files.map((f) => `${f.name} ${f.size} ${f.time}`).join('\n');
