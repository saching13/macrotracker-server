import { randomUUID } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, rmdir, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sniffPhotoType, type PhotoContentType } from '@macrotracker/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { withContext, type Db } from '../db/client.js';
import { fitProgressPhotos } from '../db/schema.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const TMP = /^[0-9a-f]{64}\.[0-9a-f-]{36}\.tmp$/;

/** How long an unreferenced file is kept: the app uploads the bytes before it syncs the row. */
export const PHOTO_GC_GRACE_MS = 24 * 60 * 60 * 1000;

export interface StoredPhoto {
  sha256: string;
  contentType: PhotoContentType;
  size: number;
}

/**
 * Progress photo files on local disk (a Docker volume), content-addressed per
 * account: `<root>/<user_id>/<sha256>`. A path is only ever built from the
 * caller's own user id and a validated hash, so one account can't reach
 * another's files.
 *
 * Files no live `fit_progress_photos` row names are removed by `sweepUser`
 * (after a photo row is deleted or changed over sync, and periodically for
 * every account) once they are older than the grace period; uploading the
 * same bytes again restarts it.
 */
export class PhotoStore {
  constructor(
    private readonly db: Db,
    readonly root: string,
    private readonly opts: { graceMs?: number; now?: () => number } = {},
  ) {}

  private dir(userId: string): string {
    if (!UUID.test(userId)) throw new Error('photo store: not a user id');
    return join(this.root, userId);
  }

  private path(userId: string, sha256: string): string {
    if (!SHA256.test(sha256)) throw new Error('photo store: not a sha256');
    return join(this.dir(userId), sha256);
  }

  /** Stores already-checked bytes under their hash. Idempotent: an existing file is kept (and its grace restarts). */
  async put(userId: string, sha256: string, bytes: Uint8Array): Promise<{ created: boolean }> {
    const path = this.path(userId, sha256);
    if (await exists(path)) {
      const now = new Date(this.now());
      await utimes(path, now, now);
      return { created: false };
    }
    await mkdir(this.dir(userId), { recursive: true, mode: 0o755 });
    // Written aside, then renamed: a reader never sees half a file.
    const tmp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, bytes, { mode: 0o644, flag: 'wx' });
      await rename(tmp, path);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
    return { created: true };
  }

  /** The account's file, or null. */
  async info(userId: string, sha256: string): Promise<StoredPhoto | null> {
    const path = this.path(userId, sha256);
    let handle;
    try {
      handle = await open(path, 'r');
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
    try {
      const { size } = await handle.stat();
      const head = new Uint8Array(12);
      await handle.read(head, 0, 12, 0);
      const contentType = sniffPhotoType(head);
      return contentType ? { sha256, contentType, size } : null;
    } finally {
      await handle.close();
    }
  }

  async read(userId: string, sha256: string): Promise<(StoredPhoto & { stream: ReadStream }) | null> {
    const found = await this.info(userId, sha256);
    return found && { ...found, stream: createReadStream(this.path(userId, sha256)) };
  }

  /** The stored files that the given hashes name (export). */
  async existing(userId: string, hashes: Iterable<string>): Promise<StoredPhoto[]> {
    const out: StoredPhoto[] = [];
    for (const sha of new Set(hashes)) {
      if (!SHA256.test(sha)) continue;
      const found = await this.info(userId, sha);
      if (found) out.push(found);
    }
    return out.sort((a, b) => a.sha256.localeCompare(b.sha256));
  }

  /** Every file of the account (account deletion). */
  async removeUser(userId: string): Promise<void> {
    await rm(this.dir(userId), { recursive: true, force: true });
  }

  /** Hashes the account's live photo rows name. */
  private async referenced(userId: string): Promise<Set<string>> {
    const rows = await withContext(this.db, { userId }, (tx) =>
      tx
        .selectDistinct({ sha: fitProgressPhotos.blobSha256 })
        .from(fitProgressPhotos)
        .where(and(eq(fitProgressPhotos.userId, userId), isNull(fitProgressPhotos.deletedAt))),
    );
    return new Set(rows.map((r) => r.sha));
  }

  /**
   * Removes the account's files that no live row names and that are older
   * than the grace period, and leftovers of interrupted uploads. Returns how
   * many files went. The folder goes too once it is empty.
   */
  async sweepUser(userId: string): Promise<number> {
    const dir = this.dir(userId);
    let names: string[];
    try {
      names = await readdir(dir);
    } catch (err) {
      if (isMissing(err)) return 0;
      throw err;
    }
    const keep = await this.referenced(userId);
    const cutoff = this.now() - (this.opts.graceMs ?? PHOTO_GC_GRACE_MS);
    let removed = 0;
    for (const name of names) {
      if (keep.has(name) || !(SHA256.test(name) || TMP.test(name))) continue;
      const path = join(dir, name);
      try {
        // Stat as late as possible: a re-upload in the meantime restarts the grace.
        if ((await stat(path)).mtimeMs > cutoff) continue;
        await unlink(path);
        removed++;
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    }
    if (removed > 0 || names.length === 0) {
      await rmdir(dir).catch(() => undefined); // only goes when empty
    }
    return removed;
  }

  /** `sweepUser` for every account folder. */
  async sweep(): Promise<{ users: number; removed: number }> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch (err) {
      if (isMissing(err)) return { users: 0, removed: 0 };
      throw err;
    }
    let users = 0;
    let removed = 0;
    for (const name of names.filter((n) => UUID.test(n))) {
      users++;
      removed += await this.sweepUser(name);
    }
    return { users, removed };
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT';
