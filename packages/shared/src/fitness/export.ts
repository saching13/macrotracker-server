import { z } from 'zod';
import { fitnessRowSchemas, type FitnessTable } from '../sync/fitness-rows.js';
import { exportedPhoto } from './photo.js';

/**
 * `GET /fitness/v1/export`: every live fitness row of the account, by table,
 * in the same shape sync uses. Deleted rows are left out. `?format=csv` gives
 * workouts or body data as CSV instead (see import.ts).
 *
 * Photo bytes aren't inlined: `photos` lists every stored image a live
 * `fit_progress_photos` row names, each with the URL to download it (same
 * session). A row whose image hasn't been uploaded yet has no entry.
 */
export const fitnessExport = z
  .object({
    exported_at: z.string(),
    /** The row shapes' version (FITNESS_SYNC_SCHEMA.max when exported). */
    schema_version: z.number().int(),
    tables: z.object(
      Object.fromEntries(Object.entries(fitnessRowSchemas).map(([t, row]) => [t, z.array(row)])) as {
        [K in FitnessTable]: z.ZodArray<(typeof fitnessRowSchemas)[K]>;
      },
    ),
    /** Empty when the server has photos switched off (PHOTOS_ENABLED=false). */
    photos: z.array(exportedPhoto),
  })
  .meta({ id: 'FitnessExport' });
export type FitnessExport = z.infer<typeof fitnessExport>;
