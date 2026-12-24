import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useUpToDate } from '../sync/up-to-date';
import type { MacroData } from './macro-data';
import { PLAN_TABLES } from './plan';
import { issueInitialTargets } from './plan-actions';

const none = () => () => undefined;

/**
 * Issues an account's first targets once everything they need is there, such
 * as when the first weigh-in comes after setup. Mounted once, in
 * MacroDataProvider; it draws nothing.
 */
export function PlanKeeper({ data }: { data: MacroData | null }): null {
  // Otherwise the targets may be on a page that hasn't arrived.
  const upToDate = useUpToDate();
  const getVersion = useCallback(() => data?.version(PLAN_TABLES) ?? 0, [data]);
  const version = useSyncExternalStore(data?.subscribe ?? none, getVersion);
  useEffect(() => {
    if (!data || !upToDate) return;
    // If it couldn't be saved, the next change tries again.
    issueInitialTargets(data).catch((e: unknown) =>
      console.warn('first targets:', e instanceof Error ? e.message : e),
    );
  }, [data, upToDate, version]);
  return null;
}
