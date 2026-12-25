import type { SyncDb } from '@macrotracker/mobile-core/sync';
import type { PhotoPose } from '@macrotracker/shared';
import { eq } from 'drizzle-orm';
import { prefs } from '../db/schema';

/* This phone's settings: never synced, and kept through a reset or another sign-in. */

/**
 * The first and the last hour the diary always shows a row for: 7 and 22 are
 * 7 AM to 10 PM, with a row for 10 PM. 24 means the same as 23.
 */
export interface DiaryHours {
  from: number;
  to: number;
}

export interface HealthChoices {
  on: boolean;
  /** When it was turned on (ISO): only what's made from then on is sent. */
  since: string;
  /** When Send Again was chosen (ISO): what the old app had sent by then is sent too. */
  again: string | null;
  readWeight: boolean;
  writeWeight: boolean;
  writeMeals: boolean;
}

export interface HealthDone {
  /** When a sync last finished (ISO). */
  at: string | null;
  /** Up to when weigh-ins were read (ISO). Null until one has arrived: iOS doesn't say if reading isn't allowed. */
  read: string | null;
}

export interface Prefs {
  diary_hours: DiaryHours;
  /** The bundled USDA file `reference_foods` was copied from (its manifest's sha256). */
  usda_version: string;
  /** Reference foods whose stars were copied from the old app (src/move/phone-only.ts). */
  moved_stars: string[];
  /** Photos copied from the old app (src/move/photos.ts), so that one deleted here since stays deleted. */
  moved_photos: string[];
  /** The accounts that skipped setup on this phone. */
  setup_skipped: string[];
  /** The poses new photos are offered; all of them until someone chooses. */
  photo_poses: PhotoPose[];
  /** Which reminders are on, and when the daily one comes (`HH:mm`). */
  reminders: { daily: boolean; time: string; checkIn: boolean };
  /** Weigh-ins in Apple Health that the old app was told to leave out, by their ids there, or that were deleted here (src/health/ignored.ts). */
  health_ignored_imports: string[];
  /** Apple Health or Health Connect, by account: another person's food never goes in (src/health/settings.ts). */
  health: Record<string, HealthChoices>;
  health_done: Record<string, HealthDone>;
  /** The photos are to be cleared, since the diary was (src/photos/stores.ts). */
  photos_clearing: true;
  /** The account as it was before the last import (src/backups/undo.ts). It goes when the account's data does. */
  undo_import: { file: string; at: string };
}

type Db = Pick<SyncDb, 'select' | 'insert'>;

export function readPref<K extends keyof Prefs>(db: Db, key: K): Prefs[K] | null {
  const row = db.select().from(prefs).where(eq(prefs.key, key)).get();
  return (row?.value as Prefs[K] | undefined) ?? null;
}

export function writePref<K extends keyof Prefs>(db: Db, key: K, value: Prefs[K]): void {
  db.insert(prefs).values({ key, value }).onConflictDoUpdate({ target: prefs.key, set: { value } }).run();
}

export function deletePref(db: Pick<SyncDb, 'delete'>, key: keyof Prefs): void {
  db.delete(prefs).where(eq(prefs.key, key)).run();
}

/** 7 AM to 10 PM, until someone chooses. */
export const DEFAULT_DIARY_HOURS: DiaryHours = { from: 7, to: 22 };

const isHour = (h: unknown): h is number => Number.isInteger(h) && (h as number) >= 0 && (h as number) <= 24;

export const validHours = (h: DiaryHours | null): h is DiaryHours =>
  h !== null && isHour(h.from) && isHour(h.to) && h.from < h.to;

/** Off, and at 8 PM, until someone chooses. */
export const DEFAULT_REMINDERS: Prefs['reminders'] = { daily: false, time: '20:00', checkIn: false };

export const readReminders = (db: Db): Prefs['reminders'] => readPref(db, 'reminders') ?? DEFAULT_REMINDERS;
