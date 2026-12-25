import type { LocalWrite } from '@macrotracker/mobile-core/sync';
import type { FitnessRow } from '@macrotracker/shared';

/** A progress photo's synced row. The image is a file named by `blob_sha256`. */
export type PhotoRow = FitnessRow<'fit_progress_photos'>;
export type PhotoWrite = LocalWrite<'fit_progress_photos'>;
