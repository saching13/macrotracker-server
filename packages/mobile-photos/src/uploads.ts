import { type HeldWork, type Timers, type Tx, backoffDelay } from '@macrotracker/mobile-core/sync';
import type { PhotoContentType } from '@macrotracker/shared';
import { eq } from 'drizzle-orm';
import type { PhotoFiles } from './files';
import type { KeyValue } from './kv';
import type { KvTable } from './tables';
import type { PhotoRow } from './types';
import { PhotoHttpError, PhotoNetworkError, type PhotoTransport } from './transport';

/*
 * The photo upload queue: images taken on this phone wait here until the
 * server has them. Persisted in `device_kv`, so a killed app picks up where it
 * stopped; the synced row doesn't wait for its image (the server is fine
 * with a row whose image arrives later).
 *
 * - Uploads run only with a transport (signed in with a password session) and
 *   with photos switched on in the app (`setEnabled`).
 * - 200 and 201 both mean the server has it: the item goes.
 * - 422 (`photo_metadata`, `hash_mismatch`, `invalid_image`) and 413 can't get
 *   better by retrying: the item stays, marked failed, for the user to see.
 * - 404 means the server has photos switched off (`PHOTOS_ENABLED=false`, no
 *   route): uploads pause until resumed (the next session, or "Try again").
 * - Anything else (offline, 429, 5xx, an expired token) retries with backoff.
 * - The queue belongs to the account the local data is tagged with: uploads
 *   hold until that tag is the signed-in account's (`owner`), so another
 *   account's image never goes up under this session. Queued images count as
 *   unsynced work (`photoUploadsHeld`), so signing in to another account
 *   doesn't forget the rows that name them.
 *
 * The persisted queue is the truth: every change and every run reads it
 * again first (a reset of the local data clears it underneath).
 */

export const UPLOADS_KEY = 'photos.uploads';

export interface UploadItem {
  sha256: string;
  content_type: PhotoContentType;
  attempts: number;
  /** Epoch ms: not before then. */
  next_at: number;
  /** A permanent failure, shown to the user. */
  error: { code: string; message: string } | null;
}

interface Persisted {
  items: UploadItem[];
  /** The server has photos switched off. */
  paused: boolean;
}

export interface UploadsSnapshot {
  /** Waiting to upload (not failed). */
  pending: number;
  failed: readonly UploadItem[];
  paused: boolean;
  /** An upload is in flight. */
  uploading: boolean;
  /** Hashes in the queue, failed or not. */
  queued: ReadonlySet<string>;
}

export interface PhotoUploadsOptions {
  kv: KeyValue;
  files: PhotoFiles;
  now?: () => number;
  timers?: Timers;
  random?: () => number;
  /** Called with a short description when a run fails unexpectedly (never bytes or URLs). */
  onError?: (message: string) => void;
  /**
   * Whether a photo row (of the signed-in account's local data) still names
   * the image; null while the rows aren't read yet. An image no row names
   * (its photo was deleted, or the local data now belongs to another account)
   * is dropped, never uploaded.
   */
  named?: (sha256: string) => boolean | null;
  /**
   * The account the local data is tagged with (the sync store's claim). With
   * it, uploads go only while it is the transport's account.
   */
  owner?: () => Promise<string | null>;
}

const PERMANENT: Record<string, string> = {
  photo_metadata: 'The server found metadata in the image. Delete the photo and take it again.',
  hash_mismatch: 'The image changed on its way to the server. Try again, or delete the photo.',
  invalid_image: 'The server couldn’t read the image. Delete the photo and take it again.',
};

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class PhotoUploads {
  private state: Persisted = { items: [], paused: false };
  private loaded: Promise<void> | null = null;
  private transport: PhotoTransport | null = null;
  /** The transport's account (the session's user id). */
  private account: string | null = null;
  private enabled = true;
  private running: Promise<void> | null = null;
  private again = false;
  private uploading = false;
  private timer: unknown = null;
  private stopped = false;
  private snap: UploadsSnapshot;
  private readonly listeners = new Set<() => void>();
  /** Serializes changes to the persisted state. */
  private chain: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;
  private readonly timers: Timers;
  private readonly random: () => number;

  constructor(private readonly o: PhotoUploadsOptions) {
    this.now = o.now ?? Date.now;
    this.timers = o.timers ?? realTimers;
    this.random = o.random ?? Math.random;
    this.snap = this.makeSnapshot();
  }

  // ── subscription (useSyncExternalStore) ──

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = () => this.snap;

  private makeSnapshot(): UploadsSnapshot {
    const { items, paused } = this.state;
    return {
      pending: items.filter((i) => !i.error).length,
      failed: items.filter((i) => i.error),
      paused,
      uploading: this.uploading,
      queued: new Set(items.map((i) => i.sha256)),
    };
  }

  private emit() {
    this.snap = this.makeSnapshot();
    for (const fn of this.listeners) fn();
  }

  // ── state ──

  /** Reads the saved queue (once; again after a failure). */
  load(): Promise<void> {
    if (!this.loaded) {
      const p = this.reread();
      this.loaded = p;
      p.catch(() => {
        if (this.loaded === p) this.loaded = null;
      });
    }
    return this.loaded;
  }

  /** Reads the saved queue again, in turn with changes. */
  private reread(): Promise<void> {
    return this.serial(async () => {
      await this.read();
      this.emit();
    });
  }

  private async read(): Promise<void> {
    const saved = await this.o.kv.get<Persisted>(UPLOADS_KEY);
    this.state =
      saved && Array.isArray(saved.items)
        ? { items: saved.items, paused: !!saved.paused }
        : { items: [], paused: false };
  }

  private serial(fn: () => Promise<void>): Promise<void> {
    const next = this.chain.then(fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** Applies a change to the queue (as saved) and saves it, one change at a time. */
  private change(fn: (s: Persisted) => Persisted): Promise<void> {
    return this.serial(async () => {
      await this.read();
      this.state = fn(this.state);
      await this.o.kv.set(UPLOADS_KEY, this.state);
      this.emit();
    });
  }

  /** Queues an image for upload (again, if it was there) and starts uploading. */
  async enqueue(sha256: string, contentType: PhotoContentType): Promise<void> {
    await this.change((s) => ({
      ...s,
      items: [
        ...s.items.filter((i) => i.sha256 !== sha256),
        { sha256, content_type: contentType, attempts: 0, next_at: 0, error: null },
      ],
    }));
    this.kick();
  }

  /** Forgets an image (its photo was deleted, or the user dismissed its failure). */
  async remove(sha256: string): Promise<void> {
    await this.change((s) => ({ ...s, items: s.items.filter((i) => i.sha256 !== sha256) }));
  }

  /**
   * Forgets the images `keep` says no longer matter (false: no photo row
   * names it). Decided inside the change, so an image queued meanwhile is
   * judged as it stands then.
   */
  async prune(keep: (sha256: string) => boolean): Promise<void> {
    await this.change((s) => ({ ...s, items: s.items.filter((i) => keep(i.sha256)) }));
  }

  /** Unpauses, retries failed and waiting items now, and starts uploading. */
  async retryAll(): Promise<void> {
    await this.change((s) => ({
      paused: false,
      items: s.items.map((i) => ({ ...i, attempts: 0, next_at: 0, error: null })),
    }));
    this.kick();
  }

  /** Unpauses (a new session: the server may have photos on now) without touching failed items. */
  async resume(): Promise<void> {
    await this.change((s) => ({ ...s, paused: false }));
    this.kick();
  }

  /**
   * Where uploads go (null: signed out, or not a password session), and
   * whose session it is (with `owner`, uploads wait for the local data to be
   * that account's).
   */
  setTransport(t: PhotoTransport | null, account: string | null = null): void {
    this.transport = t;
    this.account = account;
    this.kick();
  }

  /** Photos switched off in the app hold uploads. */
  setEnabled(on: boolean): void {
    this.enabled = on;
    this.kick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  // ── running ──

  /** Starts a run (or another after the current one). */
  kick(): void {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.loop().finally(() => {
      this.running = null;
    });
  }

  /** Resolves when no run is in progress (tests). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  private async loop(): Promise<void> {
    do {
      this.again = false;
      try {
        await this.run();
      } catch (e) {
        this.o.onError?.(e instanceof Error ? e.message : 'photo upload failed');
      }
    } while (this.again && !this.stopped);
  }

  /** Whether the local data (and so the queue) is the transport's account's. */
  private async owned(): Promise<boolean> {
    if (!this.o.owner) return true;
    const account = this.account;
    return account !== null && (await this.o.owner()) === account;
  }

  private async run(): Promise<void> {
    await this.reread();
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
    for (;;) {
      const transport = this.transport;
      if (this.stopped || !transport || !this.enabled || this.state.paused) return;
      const now = this.now();
      const item = this.state.items.find((i) => !i.error && i.next_at <= now);
      if (!item) break;
      // Another account's data (sync hasn't claimed it, or refused to): kicked again after a sync.
      if (!(await this.owned())) return;
      if (transport !== this.transport) continue;
      const named = this.o.named ? this.o.named(item.sha256) : true;
      if (named === null) return; // the rows aren't read yet: kicked again once they are
      if (!named) {
        await this.remove(item.sha256);
        continue;
      }
      const bytes = await this.o.files.read(item.sha256);
      if (!bytes) {
        await this.fail(item.sha256, 'missing', 'The image isn’t on this phone any more.');
        continue;
      }
      this.uploading = true;
      this.emit();
      try {
        await transport.upload(item.sha256, bytes, item.content_type);
        await this.remove(item.sha256);
      } catch (e) {
        if (!(await this.handle(item, e))) break;
      } finally {
        this.uploading = false;
        this.emit();
      }
    }
    this.schedule();
  }

  /** After a failed upload: true to go on with the next item. */
  private async handle(item: UploadItem, e: unknown): Promise<boolean> {
    if (e instanceof PhotoHttpError) {
      if (e.status === 404) {
        await this.change((s) => ({ ...s, paused: true }));
        return false;
      }
      if (e.status === 422 || e.status === 413) {
        const message =
          PERMANENT[e.code] ?? (e.status === 413 ? 'The image is too large for the server.' : e.message);
        await this.fail(item.sha256, e.code, message);
        return true;
      }
    } else if (!(e instanceof PhotoNetworkError)) {
      throw e;
    }
    // Offline, rate limited, a server error or an expired token: later, for every item.
    const attempts = item.attempts + 1;
    const next_at = this.now() + backoffDelay(attempts, this.random, { baseMs: 5_000, maxMs: 30 * 60_000 });
    // The others wait as long: whatever stopped this one would stop them too.
    await this.change((s) => ({
      ...s,
      items: s.items.map((i) =>
        i.sha256 === item.sha256
          ? { ...i, attempts, next_at }
          : i.error
            ? i
            : { ...i, next_at: Math.max(i.next_at, next_at) },
      ),
    }));
    return false;
  }

  private fail(sha256: string, code: string, message: string): Promise<void> {
    return this.change((s) => ({
      ...s,
      items: s.items.map((i) => (i.sha256 === sha256 ? { ...i, error: { code, message } } : i)),
    }));
  }

  /** A timer for the next waiting item. */
  private schedule(): void {
    if (this.stopped || this.state.paused) return;
    const waiting = this.state.items.filter((i) => !i.error).map((i) => i.next_at);
    if (waiting.length === 0) return;
    const ms = Math.max(0, Math.min(...waiting) - this.now());
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      this.kick();
    }, ms);
  }
}

// ── the queue as unsynced work, for the sync store ──

function saved(tx: Tx, kvTable: KvTable): Persisted {
  const row = tx.select().from(kvTable).where(eq(kvTable.key, UPLOADS_KEY)).get();
  const { items, paused } = (row?.value ?? {}) as Partial<Persisted>;
  return { items: Array.isArray(items) ? items : [], paused: !!paused };
}

type NamedImage = Pick<PhotoRow, 'blob_sha256' | 'content_type'>;

/** Queues the images that aren't queued yet. The queue in memory follows at its next run. */
export function queueImages(tx: Tx, kvTable: KvTable, images: readonly NamedImage[]): void {
  const { items, paused } = saved(tx, kvTable);
  const queued = new Set(items.map((i) => i.sha256));
  const next = [...items];
  for (const { blob_sha256: sha256, content_type } of images) {
    if (queued.has(sha256)) continue;
    queued.add(sha256);
    next.push({ sha256, content_type, attempts: 0, next_at: 0, error: null });
  }
  if (next.length === items.length) return;
  const value = { items: next, paused };
  tx.insert(kvTable)
    .values({ key: UPLOADS_KEY, value })
    .onConflictDoUpdate({ target: kvTable.key, set: { value } })
    .run();
}

/**
 * Queued images (waiting or failed) are unsynced work of the account the
 * local data belongs to: another account's sign-in must not forget the rows
 * that name them (`SqliteStore.claim`), and a reset of the local data
 * forgets them with the rows. `kvTable` is `device_kv` in the app's schema.
 * `here` reads the photo rows whose image is on this phone: a server that may
 * have lost them is sent them again (it takes an image twice).
 */
export const photoUploadsHeld = (kvTable: KvTable, here: (tx: Tx) => readonly NamedImage[]): HeldWork => ({
  count: (tx) => saved(tx, kvTable).items.length,
  serverLost: (tx) => queueImages(tx, kvTable, here(tx)),
  clear: (tx) => {
    tx.delete(kvTable).where(eq(kvTable.key, UPLOADS_KEY)).run();
  },
});
