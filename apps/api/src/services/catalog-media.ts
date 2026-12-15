import { createHash } from 'node:crypto';
import { readdir, readFile, open } from 'node:fs/promises';
import type { ReadStream } from 'node:fs';
import { join } from 'node:path';
import { exerciseMedia, MEDIA_CONTENT_TYPES, sortMedia, type ExerciseMedia } from '@macrotracker/shared';
import { z } from 'zod';

/*
 * Exercise media files (CATALOG_MEDIA_DIR, the `fit-catalog-media` volume):
 *
 *   <dir>/sha256/<sha256>   every file, named by the sha256 of its bytes
 *   <dir>/local.json        the owner's own media (`make catalog-media-local`)
 *
 * free-exercise-db's pictures are listed by the catalog seed (fit_catalog.media)
 * and fetched into the store by `make catalog-media`; the owner's are listed in
 * local.json. Both are re-creatable reference data: the backup job leaves the
 * volume out. A file the store doesn't have is simply not listed, so an empty
 * or missing directory only means a catalog without pictures.
 */

/** fixtures/fitness/free-exercise-db/media-manifest.json: what `make catalog-media` fetches. */
export const mediaManifest = z.object({
  source: z.literal('free-exercise-db'),
  repository: z.string(),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  license: z.string(),
  /** Bytes of every stored file together. */
  total_bytes: z.int(),
  files: z.array(
    z.object({
      /** In the repository's `exercises/` directory: `<exercise id>/<n>.jpg`. */
      path: z.string(),
      /** The file as the repository has it (checks the download). */
      source_sha256: z.string().regex(/^[0-9a-f]{64}$/),
      source_bytes: z.int().positive(),
      /** The file as stored and served (metadata stripped). */
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      bytes: z.int().positive(),
      content_type: z.enum(MEDIA_CONTENT_TYPES),
      width: z.int().positive().nullable(),
      height: z.int().positive().nullable(),
    }),
  ),
});
export type MediaManifest = z.infer<typeof mediaManifest>;

/** `<dir>/local.json`, written by `make catalog-media-local`. */
export const localMediaIndex = z.object({
  version: z.literal(1),
  entries: z.array(z.object({ catalog_id: z.string() }).extend(exerciseMedia.shape)),
});
export type LocalMediaIndex = z.infer<typeof localMediaIndex>;
export type LocalMediaEntry = LocalMediaIndex['entries'][number];

export const SHA256 = /^[0-9a-f]{64}$/;

/** What the store holds right now. */
export interface MediaSnapshot {
  /** Changes exactly when the stored files or local.json do. */
  key: string;
  present: ReadonlySet<string>;
  local: readonly LocalMediaEntry[];
}

const EMPTY: MediaSnapshot = { key: 'none', present: new Set(), local: [] };

function isMissing(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

const errorCode = (err: unknown) =>
  (err as { code?: string } | null)?.code ?? (err as Error)?.name ?? 'error';

export interface CatalogMediaStoreOptions {
  /** How long a snapshot is reused before the directory is looked at again. */
  recheckMs?: number;
  /** Told about a local.json that doesn't parse, or a store it can't read (both ignored). */
  warn?: (message: string) => void;
}

export class CatalogMediaStore {
  private snap: MediaSnapshot = EMPTY;
  private checkedAt = -Infinity;
  private checking: Promise<MediaSnapshot> | null = null;
  /** The last read failure warned about, so a lasting one is logged once. */
  private failed: string | null = null;

  constructor(
    /** CATALOG_MEDIA_DIR; null: no media at all. */
    readonly dir: string | null,
    private readonly o: CatalogMediaStoreOptions = {},
  ) {}

  /** The store's contents, looked at again at most every `recheckMs`. Never rejects. */
  snapshot(): Promise<MediaSnapshot> {
    if (!this.dir) return Promise.resolve(EMPTY);
    if (Date.now() - this.checkedAt < (this.o.recheckMs ?? 10_000)) return Promise.resolve(this.snap);
    this.checking ??= this.check(this.dir).finally(() => (this.checking = null));
    return this.checking;
  }

  /**
   * Reads the directory listing and local.json again (every `recheckMs`: a
   * directory's mtime is too coarse to tell whether files arrived since), and
   * keeps the snapshot (and its key) when neither changed. Media never break
   * the catalog: a store it can't read keeps the last snapshot, with a warning.
   */
  private async check(dir: string): Promise<MediaSnapshot> {
    try {
      const files = join(dir, 'sha256');
      const localPath = join(dir, 'local.json');
      let names: string[] = [];
      try {
        names = (await readdir(files)).filter((n) => SHA256.test(n)).sort();
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
      let raw: string | null = null;
      try {
        raw = await readFile(localPath, 'utf8');
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
      const key = createHash('sha256')
        .update(names.join('\n'))
        .update('\0')
        .update(raw ?? '-')
        .digest('hex');
      if (key !== this.snap.key) this.snap = { key, present: new Set(names), local: this.parseLocal(raw) };
      this.failed = null;
    } catch (err) {
      const message = `catalog media: can't read ${dir} (${errorCode(err)}); keeping what was there`;
      if (message !== this.failed) this.o.warn?.(message);
      this.failed = message;
    }
    this.checkedAt = Date.now();
    return this.snap;
  }

  private parseLocal(raw: string | null): LocalMediaEntry[] {
    if (raw === null) return [];
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      this.o.warn?.('catalog media: local.json is not JSON; ignoring it');
      return [];
    }
    const parsed = localMediaIndex.safeParse(json);
    if (parsed.success) return parsed.data.entries;
    this.o.warn?.('catalog media: local.json is not valid; ignoring it');
    return [];
  }

  /** A stored file, or null when the store doesn't have it. */
  async open(sha256: string): Promise<{ size: number; stream: ReadStream } | null> {
    if (!this.dir || !SHA256.test(sha256)) return null;
    let handle;
    try {
      handle = await open(join(this.dir, 'sha256', sha256), 'r');
    } catch (err) {
      // One unreadable file is a missing picture, not a failed request.
      if (!isMissing(err)) this.o.warn?.(`catalog media: can't open ${sha256} (${errorCode(err)})`);
      return null;
    }
    try {
      const s = await handle.stat();
      if (!s.isFile()) {
        await handle.close();
        return null;
      }
      return { size: s.size, stream: handle.createReadStream({ start: 0 }) };
    } catch (err) {
      await handle.close();
      throw err;
    }
  }
}

/**
 * An exercise's media: the seeded entries (free-exercise-db) with the owner's
 * local ones taking each role they give, only files the store has, in
 * display order.
 */
export function mergeMedia(
  seeded: readonly ExerciseMedia[],
  local: readonly ExerciseMedia[],
  present: ReadonlySet<string>,
): ExerciseMedia[] {
  const has = (m: ExerciseMedia) => present.has(m.sha256);
  const mine = local.filter(has);
  const localRoles = new Set(mine.map((m) => m.role));
  return sortMedia([...mine, ...seeded.filter((m) => has(m) && !localRoles.has(m.role))]);
}

/** The seeded media column, or nothing when it doesn't parse (media never breaks the catalog). */
export function parseSeededMedia(value: unknown): ExerciseMedia[] {
  const parsed = z.array(exerciseMedia).safeParse(value);
  return parsed.success ? parsed.data : [];
}
