import { photoUploadsHeld as heldIn } from '@macrotracker/mobile-photos/core';
import { device_kv } from '../db/schema';

/** Photos waiting to upload, as unsynced work in this app's database. */
export const photoUploadsHeld = heldIn(device_kv);
