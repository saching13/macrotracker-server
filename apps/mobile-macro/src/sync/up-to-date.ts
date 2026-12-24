import { useState } from 'react';
import { useSyncStatus } from './provider';

/**
 * Whether the account was synced since this was mounted, and nothing has
 * stopped or is under way since. Until then rows may be missing that change
 * what's right: a profile made on another device, or the targets on the page
 * after the one a sync stopped at. For what the app does by itself.
 */
export function useUpToDate(): boolean {
  const { phase, lastSyncedAt } = useSyncStatus();
  const [since] = useState(Date.now);
  // Before its first sync, the engine is idle with the time of the last one.
  return phase === 'idle' && lastSyncedAt !== null && Date.parse(lastSyncedAt) >= since;
}
