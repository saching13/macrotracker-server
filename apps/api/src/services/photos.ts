import { randomUUID } from 'node:crypto';
import type { ReadStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, rmdir, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sniffPhotoType, type PhotoContentType } from '@macrotracker/shared';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { withContext, type Db } from '../db/client.js';
import { fitProgressPhotos } from '../db/schema.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const TMP = /^[0-9a-f]{64}\.[0-9a-f-]{36}\.tmp$/;

/**
 * How long a file no row names is kept after its last upload (or the last
 * sync of a row naming it): its row may still be on its way from the phone.
 */
export const PHOTO_GC_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export interface StoredPhoto {
  sha256: string;
  contentType: PhotoContentType;
  size: number;
}

/** Photo rows a push deleted, and when (server clock, ms) the push started. */
export interface DeletedPhotoRows {
  rowIds: readonly string[];
  at: number;
}

export interface PhotoStoreOptions {
  graceMs?: number;
  now?: () => number;
  /** Tests only: runs right before `put` writes a new file and right before the sweep unlinks one. */
  hooks?: {
    beforeWrite?: (path: string) => Promise<void> | void;
    beforeUnlink?: (path: string) => Promise<void> | void;
  };
}

/**
 * One account's file operations run one at a time in this process (keyed
 * on the account's folder, so every PhotoStore on the same root shares it):
 * a sweep can't unlink a file between an upload finding it and reporting
 * it stored, nor remove the folder an upload is writing into.
 */
const locks = new Map<string, Promise<void>>();

async function locked<R>(key: string, fn: () => Promise<R>): Promise<R> {
  const prev = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => (release = resolve));
  const tail = prev.then(() => mine);
  locks.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === tail) locks.delete(key);
  }
}

/**
 * Progress photo files on local disk (a Docker volume), content-addressed per
 * account: `<root>/<user_id>/<sha256>`. A path is only ever built from the
 * caller's own user id and a validated hash, so one account can't reach
 * another's files.
 *
 * `sweepUser` (after every push that touches a photo row, and periodically
 * for every account) removes the files of photo rows a push deleted at once,
 * and files no live row names once they are older than the grace period.
 * Uploading the same bytes again, or syncing a row that names them, restarts
 * it.
 */
export class PhotoStore {
  constructor(
    private readonly db: Db,
    readonly root: string,
    private readonly opts: PhotoStoreOptions = {},
  ) {}

  private dir(userId: string): string {
    if (!UUID.test(userId)) throw new Error('photo store: not a user id');
    return join(this.root, userId);
  }

  private path(userId: string, sha256: string): string {
    if (!SHA256.test(sha256)) throw new Error('photo store: not a sha256');
    return join(this.dir(userId), sha256);
  }

  private lock<R>(userId: string, fn: () => Promise<R>): Promise<R> {
    return locked(this.dir(userId), fn);
  }

  /** Stores already-checked bytes under their hash. Idempotent: an existing file is kept (and its grace restarts). */
  put(userId: string, sha256: string, bytes: Uint8Array): Promise<{ created: boolean }> {
    const path = this.path(userId, sha256);
    return this.lock(userId, async () => {
      if (await this.restartGrace(path)) return { created: false };
      // The folder can vanish under us (a sweep in another process removing it once empty): try again.
      for (let attempt = 1; ; attempt++) {
        try {
          await this.write(userId, path, bytes);
          return { created: true };
        } catch (err) {
          if (!isMissing(err) || attempt >= 3) throw err;
        }
      }
    });
  }

  private async write(userId: string, path: string, bytes: Uint8Array): Promise<void> {
    await mkdir(this.dir(userId), { recursive: true, mode: 0o755 });
    await this.opts.hooks?.beforeWrite?.(path);
    // Written aside, then renamed: a reader never sees half a file.
    const tmp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, bytes, { mode: 0o644, flag: 'wx' });
      await rename(tmp, path);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }

  /** Sets the file's mtime to now; false if there is no such file. */
  private async restartGrace(path: string): Promise<boolean> {
    const now = new Date(this.now());
    try {
      await utimes(path, now, now);
      return true;
    } catch (err) {
      if (isMissing(err)) return false;
      throw err;
    }
  }

  /**
   * Restarts the grace period of the account's files with these hashes (the
   * rows naming them just synced). Hashes without a file are skipped.
   */
  touch(userId: string, hashes: Iterable<string>): Promise<void> {
    const paths = [...new Set(hashes)].filter((h) => SHA256.test(h)).map((h) => this.path(userId, h));
    if (paths.length === 0) return Promise.resolve();
    return this.lock(userId, async () => {
      for (const path of paths) await this.restartGrace(path);
    });
  }

  /** The account's file, or null. */
  async info(userId: string, sha256: string): Promise<StoredPhoto | null> {
    const found = await this.openPhoto(userId, sha256);
    if (!found) return null;
    await found.handle.close();
    return found.photo;
  }

  /**
   * The account's file with a stream of its bytes, or null. The stream reads
   * from the handle that was checked, so a sweep after this returns can't
   * cut it short.
   */
  read(userId: string, sha256: string): Promise<(StoredPhoto & { stream: ReadStream }) | null> {
    return this.lock(userId, async () => {
      const found = await this.openPhoto(userId, sha256);
      if (!found) return null;
      // autoClose: the handle closes when the stream ends or is destroyed.
      return { ...found.photo, stream: found.handle.createReadStream({ start: 0 }) };
    });
  }

  private async openPhoto(userId: string, sha256: string) {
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
      if (!contentType) {
        await handle.close();
        return null;
      }
      return { handle, photo: { sha256, contentType, size } satisfies StoredPhoto };
    } catch (err) {
      await handle.close();
      throw err;
    }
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
  removeUser(userId: string): Promise<void> {
    const dir = this.dir(userId);
    return this.lock(userId, () => rm(dir, { recursive: true, force: true }));
  }

  /** Hashes the account's live photo rows name. */
  private async live(userId: string): Promise<Set<string>> {
    const rows = await withContext(this.db, { userId }, (tx) =>
      tx
        .selectDistinct({ sha: fitProgressPhotos.blobSha256 })
        .from(fitProgressPhotos)
        .where(and(eq(fitProgressPhotos.userId, userId), isNull(fitProgressPhotos.deletedAt))),
    );
    return new Set(rows.map((r) => r.sha));
  }

  /** Hashes these deleted photo rows named. */
  private async deletedHashes(userId: string, rowIds: readonly string[]): Promise<Set<string>> {
    if (rowIds.length === 0) return new Set();
    const rows = await withContext(this.db, { userId }, (tx) =>
      tx
        .selectDistinct({ sha: fitProgressPhotos.blobSha256 })
        .from(fitProgressPhotos)
        .where(
          and(
            eq(fitProgressPhotos.userId, userId),
            inArray(fitProgressPhotos.id, [...rowIds]),
            isNotNull(fitProgressPhotos.deletedAt),
          ),
        ),
    );
    return new Set(rows.map((r) => r.sha));
  }

  /**
   * Removes the account's files that no live row names: at once when a row
   * in `deleted` named them (unless uploaded again since), otherwise once
   * they are older than the grace period; and leftovers of interrupted
   * uploads. Returns how many files went. The folder goes too once it is
   * empty.
   */
  sweepUser(userId: string, deleted?: DeletedPhotoRows): Promise<number> {
    const dir = this.dir(userId);
    return this.lock(userId, async () => {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch (err) {
        if (isMissing(err)) return 0;
        throw err;
      }
      const cutoff = this.now() - (this.opts.graceMs ?? PHOTO_GC_GRACE_MS);
      const dead = deleted ? await this.deletedHashes(userId, deleted.rowIds) : new Set<string>();
      const goes = async (name: string, live: Set<string>) => {
        if (live.has(name)) return false;
        const { mtimeMs } = await stat(join(dir, name));
        return mtimeMs <= cutoff || (deleted !== undefined && dead.has(name) && mtimeMs <= deleted.at);
      };

      let live = await this.live(userId);
      const candidates: string[] = [];
      for (const name of names) {
        if (!(SHA256.test(name) || TMP.test(name))) continue;
        try {
          if (await goes(name, live)) candidates.push(name);
        } catch (err) {
          if (!isMissing(err)) throw err;
        }
      }
      let removed = 0;
      if (candidates.length > 0) {
        // A row naming a candidate may have synced meanwhile (the database isn't under this lock): look again,
        // and stat right before unlinking.
        live = await this.live(userId);
        for (const name of candidates) {
          const path = join(dir, name);
          try {
            if (!(await goes(name, live))) continue;
            await this.opts.hooks?.beforeUnlink?.(path);
            await unlink(path);
            removed++;
          } catch (err) {
            if (!isMissing(err)) throw err;
          }
        }
      }
      if (removed > 0 || names.length === 0) {
        await rmdir(dir).catch(() => undefined); // only goes when empty
      }
      return removed;
    });
  }

  /**
   * `sweepUser` for every account folder. An account that fails is reported
   * to `onError` (by id only) and skipped; the others are still swept.
   */
  async sweep(
    onError?: (userId: string, err: unknown) => void,
  ): Promise<{ users: number; removed: number; failed: number }> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch (err) {
      if (isMissing(err)) return { users: 0, removed: 0, failed: 0 };
      throw err;
    }
    let users = 0;
    let removed = 0;
    let failed = 0;
    for (const name of names.filter((n) => UUID.test(n))) {
      users++;
      try {
        removed += await this.sweepUser(name);
      } catch (err) {
        failed++;
        onError?.(name, err);
      }
    }
    return { users, removed, failed };
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }
}

/** What may be logged about a file system error: its code and call, never its path or message. */
export const fsErrorFields = (err: unknown) => {
  const e = err as NodeJS.ErrnoException | undefined;
  return { code: e?.code ?? 'unknown', syscall: e?.syscall };
};

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT';
