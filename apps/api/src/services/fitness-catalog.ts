import { createHash } from 'node:crypto';
import type { CatalogExercise, ExerciseMedia } from '@macrotracker/shared';
import { asc } from 'drizzle-orm';
import { withContext, type Db } from '../db/client.js';
import { fitCatalog } from '../db/schema.js';
import { CatalogMediaStore, mergeMedia, parseSeededMedia, type MediaSnapshot } from './catalog-media.js';

export interface Catalog {
  /** A hash of the contents (media included): changes exactly when the catalog does. */
  version: string;
  exercises: CatalogExercise[];
  byId: ReadonlyMap<string, CatalogExercise>;
  /** Every media file the catalog lists, by sha256 (what the media route may serve). */
  media: ReadonlyMap<string, ExerciseMedia>;
}

/**
 * The shared exercise catalog. Only migrations change its rows, and they run
 * before the server starts, so they're read once and kept in memory. Its
 * media come from the store too (CATALOG_MEDIA_DIR), which `make
 * catalog-media` fills while the server runs: the catalog is put together
 * again whenever the store changes.
 */
export class FitnessCatalog {
  private loading: Promise<CatalogExercise[]> | null = null;
  private built: { key: string; catalog: Catalog } | null = null;

  constructor(
    private readonly db: Db,
    private readonly store: CatalogMediaStore = new CatalogMediaStore(null),
  ) {}

  async get(userId: string): Promise<Catalog> {
    this.loading ??= this.load(userId).catch((err: unknown) => {
      this.loading = null;
      throw err;
    });
    const rows = await this.loading;
    const snap = await this.store.snapshot();
    if (this.built?.key !== snap.key) this.built = { key: snap.key, catalog: build(rows, snap) };
    return this.built.catalog;
  }

  private async load(userId: string): Promise<CatalogExercise[]> {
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
      media: parseSeededMedia(r.media),
    }));
    // Hash in code-unit order (like the generator), not the database collation's.
    return exercises.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
}

function build(rows: readonly CatalogExercise[], snap: MediaSnapshot): Catalog {
  const local = new Map<string, ExerciseMedia[]>();
  for (const { catalog_id, ...m } of snap.local) {
    if (!local.has(catalog_id)) local.set(catalog_id, []);
    local.get(catalog_id)!.push(m);
  }
  const media = new Map<string, ExerciseMedia>();
  const exercises = rows.map((x) => {
    const merged = mergeMedia(x.media, local.get(x.id) ?? [], snap.present);
    for (const m of merged) media.set(m.sha256, m);
    return { ...x, media: merged };
  });
  const version = createHash('sha256').update(JSON.stringify(exercises)).digest('hex').slice(0, 16);
  return { version, exercises, byId: new Map(exercises.map((x) => [x.id, x])), media };
}
