import type { Also } from '@macrotracker/mobile-core/sync';
import { backup, SYNC_TABLES, type SyncTable } from '@macrotracker/shared';
import type { Account } from '../data/replace';
import type { MacroData } from '../data/macro-data';
import { reference_foods } from '../db/schema';
import { copyOf, type Here, readHere, rowsChanged, wanted } from './contents';
import { drawn, stopIfCanceled } from './steps';
import { noteCopy, saveCopy, sweepFiles, undoCopy, type UndoCopy } from './undo';
import { Problem } from './words';

/*
 * Replacing the account's data with a file's: what it would change, then
 * doing it. Only what was looked at is ever replaced.
 */

/** What a file would change, worked out from the account as it is on this phone. */
export interface Review {
  file: backup.Backup;
  here: Here;
  replacement: backup.Replacement;
  /** Rows added or changed, and deleted. */
  written: number;
  deleted: number;
  /** The account and this phone already have exactly what's in the file. */
  nothing: boolean;
  /** Both have data, and no row of the account is in the file: another account's, perhaps. */
  unrelated: boolean;
}

const same = (a: readonly string[], b: readonly string[]) => a.join('\n') === b.join('\n');

export function review(data: MacroData, picked: backup.Backup): Review {
  const file = wanted(picked);
  const here = readHere(data);
  const replacement = backup.planReplace({ have: here.rows, file });
  // One star each: a file may be put together by hand.
  replacement.stars = [...new Set(replacement.stars)].sort();
  const { upserts, deletes, stars, indb, counts } = replacement;
  const known = new Set(
    data.db
      .select({ id: reference_foods.id })
      .from(reference_foods)
      .all()
      .map((f) => f.id),
  );
  const count = (of: (table: SyncTable) => number) =>
    // Every account has settings, and one profile with the same id.
    SYNC_TABLES.filter((t) => t !== 'app_meta' && t !== 'user_profile').reduce((n, t) => n + of(t), 0);
  const mine = count((t) => here.rows[t].length);
  return {
    file,
    here,
    replacement,
    written: upserts.length,
    deleted: deletes.length,
    nothing:
      upserts.length + deletes.length === 0 &&
      same(stars, here.stars) &&
      indb.every((f) => known.has(String(f.id))),
    unrelated:
      mine > 0 &&
      count((t) => counts[t]) > 0 &&
      count((t) => deletes.filter((d) => d.table === t).length) === mine,
  };
}

export type Step = 'saving' | 'syncing' | 'replacing';

export interface ReplaceOptions {
  replaceAll: (r: backup.Replacement, version: number, also: Also) => Promise<void>;
  /** Syncs to the end, or rejects with a Problem. */
  finishSync: () => Promise<void>;
  onStep: (step: Step) => void;
  signal?: AbortSignal;
  appVersion: string;
}

/** `changed`: the account isn't what was looked at anymore, and nothing was replaced. */
export type Outcome = { changed: Review } | { rows: Account['rows'] };

/**
 * Makes the account what `shown` said. First the account as it is now is
 * saved; without that nothing is replaced. The sync comes after, right before
 * replacing, so that an edit made elsewhere meanwhile has hardly any time to
 * arrive unseen.
 */
export async function replaceEverything(data: MacroData, shown: Review, o: ReplaceOptions): Promise<Outcome> {
  try {
    o.onStep('saving');
    await drawn(o.signal);
    const copy = await save(data, shown.here, o.appVersion);
    stopIfCanceled(o.signal);
    o.onStep('syncing');
    await o.finishSync();
    stopIfCanceled(o.signal);
    o.onStep('replacing');
    await drawn(o.signal);
    // From here to the write nothing waits, so nothing can come in between.
    const now = readHere(data);
    if (rowsChanged(shown.here.rows, now.rows) > 0 || !same(shown.here.stars, now.stars)) {
      return { changed: review(data, shown.file) };
    }
    try {
      await o.replaceAll(shown.replacement, now.version, (tx) => noteCopy(tx, copy));
    } catch (e) {
      // Once the copy is noted, so is everything else: then it only went wrong afterwards.
      if (undoCopy(data.db)?.file !== copy.file) throw e;
    }
    return { rows: readHere(data).rows };
  } finally {
    sweepFiles(data.db);
  }
}

async function save(data: MacroData, here: Here, appVersion: string): Promise<UndoCopy> {
  try {
    return await saveCopy(copyOf(data, here, { at: data.now(), appVersion }));
  } catch {
    throw new Problem(
      'Nothing Was Replaced',
      'Your account as it is now couldn’t be saved on this phone first, so there’d be no way back. Make some room on it, then try again.',
    );
  }
}
