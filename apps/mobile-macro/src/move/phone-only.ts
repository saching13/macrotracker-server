import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { eq } from 'drizzle-orm';
import type { MacroData } from '../data/macro-data';
import { reference_foods, reference_stars } from '../db/schema';
import { readPref, writePref } from '../prefs/prefs';
import type { PhoneOnly } from './old-app';

/*
 * What never syncs, copied from the old app: INDB's foods, and stars on
 * reference foods. The stars copied are remembered (`moved_stars`), so that
 * one taken away here since isn't put back by copying again.
 */

export interface CopyPlan {
  /** INDB foods this app doesn't have yet. */
  foods: number;
  /** Stars this app doesn't have yet. */
  stars: number;
  /** Stars copied before and taken away here since: they stay away. */
  removedHere: number;
}

type Reads = Pick<SyncDb, 'select' | 'insert'>;

function missing(db: Reads, from: PhoneOnly) {
  const have = new Set(
    db
      .select({ id: reference_foods.id })
      .from(reference_foods)
      .where(eq(reference_foods.source, 'indb'))
      .all()
      .map((f) => f.id),
  );
  const starred = new Set(
    db
      .select()
      .from(reference_stars)
      .all()
      .map((s) => s.food_id),
  );
  const moved = new Set(readPref(db, 'moved_stars') ?? []);
  const notHere = from.stars.filter((id) => !starred.has(id));
  return {
    foods: from.indbFoods.filter((f) => !have.has(f.id)),
    stars: notHere.filter((id) => !moved.has(id)),
    removedHere: notHere.filter((id) => moved.has(id)).length,
    moved,
  };
}

/** What copying would add now. */
export function planCopy(db: Reads, from: PhoneOnly): CopyPlan {
  const { foods, stars, removedHere } = missing(db, from);
  return { foods: foods.length, stars: stars.length, removedHere };
}

/** SQLite takes a limited number of values at once. */
const BATCH = 50;
const batches = <T>(all: readonly T[]) =>
  Array.from({ length: Math.ceil(all.length / BATCH) }, (_, i) => all.slice(i * BATCH, (i + 1) * BATCH));

/** Adds what's missing, all of it or nothing. Returns what it added. */
export function copyPhoneOnly(data: MacroData, from: PhoneOnly): CopyPlan {
  const added = data.db.transaction((tx) => {
    const { foods, stars, removedHere, moved } = missing(tx, from);
    for (const some of batches(foods)) tx.insert(reference_foods).values(some).run();
    for (const some of batches(stars)) {
      tx.insert(reference_stars)
        .values(some.map((food_id) => ({ food_id })))
        .run();
    }
    writePref(tx, 'moved_stars', [...new Set([...moved, ...from.stars])]);
    return { foods: foods.length, stars: stars.length, removedHere };
  });
  data.changed(['reference_foods', 'reference_stars']);
  return added;
}
