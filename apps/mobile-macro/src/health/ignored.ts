import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { readPref, writePref } from '../prefs/prefs';

const MOST = 1000;

/** Keeps weigh-ins in Health from being read (again), by their ids there: the latest, as the old app does. Whether any is new. */
export function ignoreImports(db: Pick<SyncDb, 'select' | 'insert'>, ids: readonly string[]): boolean {
  const kept = readPref(db, 'health_ignored_imports') ?? [];
  const all = [...new Set([...kept, ...ids])].slice(-MOST);
  if (all.length === kept.length && all.every((id, i) => id === kept[i])) return false;
  writePref(db, 'health_ignored_imports', all);
  return true;
}
