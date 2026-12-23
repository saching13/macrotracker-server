import { useIsFocused, usePathname, useRouter, useSegments } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useSetupNeeded } from '../data/plan-hooks';
import { useSession } from '../session';
import { useSyncStatus } from '../sync/provider';

/**
 * Opens first-time setup for an account without a profile, once for each
 * account while the app is open. Mounted with the tabs; it draws nothing.
 */
export function SetupGate(): null {
  const router = useRouter();
  const { userId } = useSession();
  const needed = useSetupNeeded();
  const settled = useSyncSettled();
  const atSetup = usePathname() === '/setup';
  // Nothing is over the tabs. Choose a Date is a sheet inside one.
  const inTabs = useIsFocused();
  const inSheet = (useSegments() as string[]).includes('diary-date');

  const offeredTo = useRef<string | null>(null);
  useEffect(() => {
    if (!needed || offeredTo.current === userId) return;
    if (atSetup) {
      offeredTo.current = userId; // someone opened it themselves
    } else if (settled && inTabs && !inSheet) {
      offeredTo.current = userId;
      router.navigate('/setup');
    }
  }, [needed, settled, atSetup, inTabs, inSheet, userId, router]);
  return null;
}

/**
 * Whether a sync has ended since this was mounted, either way. Until then a
 * profile made on another device, or by the old app, may be on its way.
 */
function useSyncSettled(): boolean {
  const { phase, lastSyncedAt } = useSyncStatus();
  const [since] = useState(Date.now);
  if (phase === 'syncing') return false;
  // Before its first sync, the engine is idle with the time of the last one.
  return phase !== 'idle' || (lastSyncedAt !== null && Date.parse(lastSyncedAt) >= since);
}
