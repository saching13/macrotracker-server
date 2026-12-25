import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { and, eq, isNotNull, ne } from 'drizzle-orm';
import { useEffect, useState } from 'react';
import { useLive } from '../data/hooks';
import type { MacroData } from '../data/macro-data';
import { health_records } from '../db/schema';
import { type HealthChoices, type HealthDone, readPref, writePref } from '../prefs/prefs';
import { useReturns } from '../reminders/settings';
import { useSession } from '../session';
import { healthDevice, type HealthState } from './device';

/* What the person chose for Health. It's this phone's, and one account's: someone else who signs in starts with it off. */

type Db = Pick<SyncDb, 'select' | 'insert'>;

const OFF: HealthChoices = {
  on: false,
  since: '',
  again: null,
  readWeight: true,
  writeWeight: true,
  writeMeals: true,
};
const NEVER: HealthDone = { at: null, read: null };

export const readChoices = (db: Db, accountId: string): HealthChoices =>
  readPref(db, 'health')?.[accountId] ?? OFF;
export const readDone = (db: Db, accountId: string): HealthDone =>
  readPref(db, 'health_done')?.[accountId] ?? NEVER;

export function changeChoices(data: MacroData, accountId: string, change: Partial<HealthChoices>): void {
  const next = { ...readChoices(data.db, accountId), ...change };
  writePref(data.db, 'health', { ...readPref(data.db, 'health'), [accountId]: next });
  data.changed(PREFS);
}

export function saveDone(data: MacroData, accountId: string, change: Partial<HealthDone>): void {
  const next = { ...readDone(data.db, accountId), ...change };
  writePref(data.db, 'health_done', { ...readPref(data.db, 'health_done'), [accountId]: next });
  data.changed(PREFS);
}

/**
 * Sends what the old app had sent too, once its records are deleted from
 * Health. This app's own are sent again as well, in case they went with them;
 * one that's still there is replaced.
 */
export function sendAgain(data: MacroData, accountId: string): void {
  data.db
    .update(health_records)
    .set({ fingerprint: '' })
    .where(
      and(
        eq(health_records.account_id, accountId),
        ne(health_records.kind, 'imported'),
        isNotNull(health_records.fingerprint),
      ),
    )
    .run();
  changeChoices(data, accountId, { again: data.now().toISOString() });
}

const PREFS = ['prefs'] as const;

/** The signed-in account's choices; null until the data is open. */
export function useHealthChoices(): HealthChoices | null {
  const { userId } = useSession();
  return useLive(PREFS, (d) => (userId ? readChoices(d.db, userId) : OFF), [userId]);
}
export function useHealthDone(): HealthDone {
  const { userId } = useSession();
  return useLive(PREFS, (d) => (userId ? readDone(d.db, userId) : NEVER), [userId]) ?? NEVER;
}

/** Whether there's a Health to use; null: not known yet. */
export function useHealthState(): HealthState | null {
  const [state, setState] = useState<HealthState | null>(null);
  const returns = useReturns(); // Health Connect may have been installed meanwhile
  useEffect(() => {
    let live = true;
    healthDevice.state().then(
      (s) => live && setState(s),
      () => live && setState('none'),
    );
    return () => void (live = false);
  }, [returns]);
  return state;
}
