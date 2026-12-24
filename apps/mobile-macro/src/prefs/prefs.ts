import type { SyncDb } from '@macrotracker/mobile-core/sync';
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

export interface Prefs {
  diary_hours: DiaryHours;
  /** The bundled USDA file `reference_foods` was copied from (its manifest's sha256). */
  usda_version: string;
  /** Reference foods whose stars were copied from the old app (src/move/phone-only.ts). */
  moved_stars: string[];
  /** The accounts that skipped setup on this phone. */
  setup_skipped: string[];
}

type Db = Pick<SyncDb, 'select' | 'insert'>;

export function readPref<K extends keyof Prefs>(db: Db, key: K): Prefs[K] | null {
  const row = db.select().from(prefs).where(eq(prefs.key, key)).get();
  return (row?.value as Prefs[K] | undefined) ?? null;
}

export function writePref<K extends keyof Prefs>(db: Db, key: K, value: Prefs[K]): void {
  db.insert(prefs).values({ key, value }).onConflictDoUpdate({ target: prefs.key, set: { value } }).run();
}

/** 7 AM to 10 PM, until someone chooses. */
export const DEFAULT_DIARY_HOURS: DiaryHours = { from: 7, to: 22 };

const isHour = (h: unknown): h is number => Number.isInteger(h) && (h as number) >= 0 && (h as number) <= 24;

export const validHours = (h: DiaryHours | null): h is DiaryHours =>
  h !== null && isHour(h.from) && isHour(h.to) && h.from < h.to;
