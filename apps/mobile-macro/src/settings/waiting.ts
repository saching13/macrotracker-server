import type { SyncStatusInfo } from '@macrotracker/mobile-core';
import { usePhotoSync } from '../photos/provider';
import { useSyncStatus } from '../sync/provider';

/**
 * The diary's sync, with the photos that wait counted among its changes. None
 * wait for a server that doesn't store photos.
 */
export function useAllSync(): SyncStatusInfo {
  const sync = useSyncStatus();
  const { served, waiting, failed } = usePhotoSync();
  return { ...sync, pending: sync.pending + (served ? waiting + failed : 0) };
}
