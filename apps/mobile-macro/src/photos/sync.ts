import { createSync } from '@macrotracker/mobile-core';
import { photoDomain } from './domain';
import { photosDb, photoUploads } from './stores';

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
  held: photoUploads,
  optional: true,
});
