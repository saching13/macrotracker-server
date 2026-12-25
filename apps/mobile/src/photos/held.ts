import { photoUploadsHeld as heldIn } from '@macrotracker/mobile-photos/core';
import { deviceFiles } from '@macrotracker/mobile-photos/files.device';
import { device_kv, fit_progress_photos } from '../db/schema';

/** Photos waiting to upload, as unsynced work in this app's database. */
export const photoUploadsHeld = heldIn(device_kv, (tx) =>
  tx
    .select({ blob_sha256: fit_progress_photos.blob_sha256, content_type: fit_progress_photos.content_type })
    .from(fit_progress_photos)
    .all()
    .filter((r) => deviceFiles.has(r.blob_sha256)),
);
