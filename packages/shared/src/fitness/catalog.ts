import { z } from 'zod';
import { EQUIPMENT, EXERCISE_TYPES, MUSCLE_GROUPS } from './enums.js';
import { exerciseMedia } from './media.js';

/**
 * The shared exercise catalog (`GET /fitness/v1/catalog`): reference data
 * seeded from free-exercise-db (public domain), the same for every account.
 * User exercises point at it with `catalog_id`.
 *
 * Caching: the response carries a `version` (a hash of the catalog's
 * contents). Send it back as `?version=`; when it still matches, the reply is
 * `unchanged: true` with no exercises, and the cached copy stays good.
 */
export const catalogExercise = z
  .object({
    id: z.string(),
    title: z.string(),
    type: z.enum(EXERCISE_TYPES),
    equipment: z.enum(EQUIPMENT),
    primary_muscle: z.enum(MUSCLE_GROUPS),
    secondary_muscles: z.array(z.enum(MUSCLE_GROUPS)),
    /** Other names it goes by (Hevy's titles among them), for search and import matching. */
    aliases: z.array(z.string()),
    /** free-exercise-db's category: strength, cardio, stretching, … */
    category: z.string(),
    instructions: z.array(z.string()),
    /**
     * Pictures (later GIFs and videos) of it, in display order, that this server has: start and end
     * positions alternate as a two-frame animation. Empty when the server hasn't fetched any (`make
     * catalog-media`); a file can still be missing (404), so show a placeholder then.
     */
    media: z.array(exerciseMedia),
  })
  .meta({ id: 'CatalogExercise' });
export type CatalogExercise = z.infer<typeof catalogExercise>;

export const catalogQuery = z.object({
  /** The version the client has cached. */
  version: z.string().max(64).optional(),
});

export const catalogResponse = z
  .object({
    version: z.string(),
    /** True when `?version=` matched: `exercises` is empty and the cached copy is current. */
    unchanged: z.boolean(),
    exercises: z.array(catalogExercise),
  })
  .meta({ id: 'CatalogResponse' });
export type CatalogResponse = z.infer<typeof catalogResponse>;
