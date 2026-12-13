import { createHash } from 'node:crypto';
import type { CatalogExercise } from '@macrotracker/shared';
import { asc } from 'drizzle-orm';
import { withContext, type Db } from '../db/client.js';
import { fitCatalog } from '../db/schema.js';

export interface Catalog {
  /** A hash of the contents: changes exactly when the catalog does. */
  version: string;
  exercises: CatalogExercise[];
  byId: ReadonlyMap<string, CatalogExercise>;
}

/**
 * The shared exercise catalog. Only migrations change it, and they run before
 * the server starts, so it's read once and kept in memory.
 */
export class FitnessCatalog {
  private loading: Promise<Catalog> | null = null;

  constructor(private readonly db: Db) {}

  get(userId: string): Promise<Catalog> {
    this.loading ??= this.load(userId).catch((err: unknown) => {
      this.loading = null;
      throw err;
    });
    return this.loading;
  }

  private async load(userId: string): Promise<Catalog> {
    const rows = await withContext(this.db, { userId }, (tx) =>
      tx.select().from(fitCatalog).orderBy(asc(fitCatalog.id)),
    );
    const exercises = rows.map((r): CatalogExercise => ({
      id: r.id,
      title: r.title,
      type: r.type as CatalogExercise['type'],
      equipment: r.equipment as CatalogExercise['equipment'],
      primary_muscle: r.primaryMuscle as CatalogExercise['primary_muscle'],
      secondary_muscles: r.secondaryMuscles as CatalogExercise['secondary_muscles'],
      aliases: r.aliases,
      category: r.category,
      instructions: r.instructions,
    }));
    // Hash in code-unit order (like the generator), not the database collation's.
    exercises.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const version = createHash('sha256').update(JSON.stringify(exercises)).digest('hex').slice(0, 16);
    return { version, exercises, byId: new Map(exercises.map((x) => [x.id, x])) };
  }
}
