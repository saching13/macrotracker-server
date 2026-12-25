import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useLive } from '../data/hooks';
import type { MacroData } from '../data/macro-data';
import { type Prefs, readReminders, writePref } from '../prefs/prefs';
import { type Permission, reminderDevice } from './device';

type Reminders = Prefs['reminders'];

const PREFS = ['prefs'] as const;
/** What's on, on this phone; null until the data is open. */
export const useReminders = (): Reminders | null => useLive(PREFS, (d) => readReminders(d.db));

/** Saves it; RemindersKeeper then plans by it. */
export function changeReminders(data: MacroData, change: Partial<Reminders>): void {
  writePref(data.db, 'reminders', { ...readReminders(data.db), ...change });
  data.changed(PREFS);
}

/** Counts the app's returns to the front: what was changed in the phone's settings may differ since. */
export function useReturns(): number {
  const [returns, setReturns] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setReturns((n) => n + 1);
    });
    return () => sub.remove();
  }, []);
  return returns;
}

/** Whether reminders may show (null: not known yet), and how to ask. */
export function usePermission(): { permission: Permission | null; allow: () => Promise<boolean> } {
  const [permission, setPermission] = useState<Permission | null>(null);
  const returns = useReturns();
  const read = useCallback(
    () =>
      reminderDevice.permission().then(setPermission, () => {
        // Can't be told: nothing to say about it.
      }),
    [],
  );
  useEffect(() => void read(), [read, returns]);
  const allow = useCallback(async () => {
    const granted = await reminderDevice.allow().catch(() => false);
    await read();
    return granted;
  }, [read]);
  return { permission, allow };
}
