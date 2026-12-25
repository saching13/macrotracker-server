import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { FOOD_TABLES } from '../data/foods';
import type { LocalTable } from '../data/macro-data';
import { useMacroData } from '../data/provider';
import { useReturns } from '../reminders/settings';
import { useSession } from '../session';
import { useSyncStatus } from '../sync/provider';
import { health } from './runner';
import { useHealthChoices } from './settings';

/** What a record in Health is made of. */
const TABLES: readonly LocalTable[] = ['log_entries', 'weight_entries', 'recipes', ...FOOD_TABLES];
/** A burst of edits is one sync. */
const QUIET_MS = 3000;
const none = () => () => undefined;

/**
 * Keeps Health up to date with the diary, while it's on: after a change here,
 * and after each sync with the server. Mounted for as long as the app runs.
 */
export function HealthKeeper(): null {
  const { signedIn, userId } = useSession();
  const data = useMacroData();
  const { phase, lastSyncedAt } = useSyncStatus();
  const returns = useReturns();
  // Whatever synced before the app was last away may be old by now.
  const since = useMemo(() => Date.now(), [returns]);
  const whole = phase === 'idle' && lastSyncedAt !== null && Date.parse(lastSyncedAt) >= since;
  const accountId = signedIn && whole ? userId : null;
  useEffect(() => {
    health.allow(data && accountId ? { data, accountId } : null);
    return () => health.allow(null);
  }, [data, accountId]);

  const choices = useHealthChoices();
  const chosen = choices?.on ? JSON.stringify(choices) : null;
  const getVersion = useCallback(() => data?.version(TABLES) ?? 0, [data]);
  const version = useSyncExternalStore(data?.subscribe ?? none, getVersion);
  useEffect(() => {
    if (!data || !accountId || chosen === null) return;
    const t = setTimeout(() => void health.sync(), QUIET_MS);
    return () => clearTimeout(t);
  }, [data, accountId, chosen, version, lastSyncedAt]);
  return null;
}
