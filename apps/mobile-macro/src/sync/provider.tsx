import { createSync } from '@macrotracker/mobile-core';
import { openStores, photosHeld } from '../photos/stores';
import { macroDomain } from './domain';

/** Sync for the diary's domain. Photos that aren't on the server count as unsynced changes. */
export const { SyncProvider, useSyncStatus, useLocalWrite, useLocalData, useServerChange } = createSync({
  open: openStores,
  domain: macroDomain,
  held: photosHeld,
});
