import { createSync } from '@macrotracker/mobile-core';
import { withUndoCopy } from '../backups/undo';
import { openStores, photosHeld } from '../photos/stores';
import { macroDomain } from './domain';

/** Sync for the diary's domain. Photos that aren't on the server count as unsynced changes. */
export const { SyncProvider, useSyncStatus, useLocalWrite, useLocalData, useServerChange } = createSync({
  ...withUndoCopy({ open: openStores, held: photosHeld }),
  domain: macroDomain,
});
