import { useIsFocused, usePathname, useRouter, useSegments } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useSetupNeeded } from '../data/plan-hooks';
import { useSession } from '../session';
import { useUpToDate } from '../sync/up-to-date';

/**
 * Opens first-time setup for an account without a profile, once for each
 * account while the app is open. Mounted with the tabs; it draws nothing.
 */
export function SetupGate(): null {
  const router = useRouter();
  const { userId } = useSession();
  const needed = useSetupNeeded();
  // Setup would replace a profile that's on its way.
  const upToDate = useUpToDate();
  const atSetup = usePathname() === '/setup';
  // Nothing is over the tabs. Choose a Date is a sheet inside one.
  const inTabs = useIsFocused();
  const inSheet = (useSegments() as string[]).includes('diary-date');

  const offeredTo = useRef<string | null>(null);
  useEffect(() => {
    if (!needed || offeredTo.current === userId) return;
    if (atSetup) {
      offeredTo.current = userId; // someone opened it themselves
    } else if (upToDate && inTabs && !inSheet) {
      offeredTo.current = userId;
      router.navigate('/setup');
    }
  }, [needed, upToDate, atSetup, inTabs, inSheet, userId, router]);
  return null;
}
