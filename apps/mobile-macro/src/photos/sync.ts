import { createSync } from '@macrotracker/mobile-core';
import { photoUploadsHeld } from '@macrotracker/mobile-photos/core';
import { device_kv } from './db/schema';
import { photoDomain } from './domain';
import { photosDb } from './stores';

/**
 * Sync for the photo rows, beside the diary's. A server may not have them. Only
 * PhotosProvider mounts it, once the photos are the signed-in account's.
 */
export const {
  SyncProvider: PhotoSyncProvider,
  useSyncStatus: usePhotoSyncStatus,
  useLocalWrite: usePhotoWrite,
  useLocalData: usePhotoStore,
} = createSync({
  open: async () => photosDb(),
  domain: photoDomain,
  held: photoUploadsHeld(device_kv),
  optional: true,
});
