import type { SyncWireSchemas } from '../api/sync.js';
import type { SyncDomainDef } from './domain.js';
import { FITNESS_SYNC, fitnessRowSchemas } from './fitness-rows.js';

/**
 * Fitness's domain with only its photo rows, for an app that has progress
 * photos and nothing else of fitness: the same name, address and schema
 * versions. Its wire schemas are the whole domain's, as a server that doesn't
 * know the pull's `tables` answers with every table.
 */
export const PHOTO_SYNC: SyncDomainDef<'fit_progress_photos'> = {
  name: FITNESS_SYNC.name,
  tag: FITNESS_SYNC.tag,
  schema: FITNESS_SYNC.schema,
  tables: ['fit_progress_photos'],
  rows: { fit_progress_photos: fitnessRowSchemas.fit_progress_photos },
  keyColumn: () => 'id',
  wire: FITNESS_SYNC.wire as unknown as SyncWireSchemas<'fit_progress_photos'>,
};
