import type { LocalDomain } from '@macrotracker/mobile-core/sync';
import { PHOTO_SYNC } from '@macrotracker/shared';
import { fit_progress_photos } from './db/schema';

export type PhotoTable = 'fit_progress_photos';

/** Fitness's domain on this phone, with only its photo rows. */
export const photoDomain: LocalDomain<PhotoTable> = {
  def: PHOTO_SYNC,
  tables: { fit_progress_photos },
  /** Fitness's, as the photo rows are at it; checked against the server's FITNESS_SYNC_SCHEMA. */
  schemaVersion: 2,
  part: true,
};
