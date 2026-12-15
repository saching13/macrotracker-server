import type { MediaFiles, Sha256 } from './files';
import type { MediaTransport } from './transport';

/*
 * Exercise media on the phone: downloaded with the session's token the first
 * time a picture is shown, checked against its hash, and kept by hash so it
 * shows offline after. The files are capped (`maxBytes`): past it, the least
 * recently shown are removed (they download again when shown). <Image> only
 * ever gets a local `file://` URI.
 */

export type MediaState =
  | { kind: 'local'; uri: string }
  | { kind: 'loading' }
  /** The server doesn't have it (not fetched there, or no longer listed). */
  | { kind: 'missing' }
  /** Signed out, offline, or a damaged download: try again later. */
  | { kind: 'unavailable' };

export const DEFAULT_MEDIA_MAX_BYTES = 100 * 1024 * 1024;

export interface MediaCacheOptions {
  files: MediaFiles;
  sha256: Sha256;
  /** The most the files may take; the least recently shown go first. */
  maxBytes?: number;
  /** Downloads at once, at most. */
  concurrency?: number;
  now?: () => number;
}

export class MediaCache {
  private transport: MediaTransport | null = null;
  private readonly inflight = new Map<string, Promise<MediaState>>();
  /** Hashes the server said it doesn't have, this app run (not asked again). */
  private readonly missing = new Set<string>();
  /** When each file was last shown (the saved times, once read). */
  private usage: Map<string, number> | null = null;
  /** Shown before the saved times were read; merged over them on load. */
  private readonly shownEarly = new Map<string, number>();
  private usageLoading: Promise<Map<string, number>> | null = null;
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly o: MediaCacheOptions) {}

  setTransport(t: MediaTransport | null): void {
    this.transport = t;
    this.missing.clear();
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  /** The picture's local state right now, without fetching anything (and it counts as shown). */
  peek(sha256: string): MediaState | null {
    const uri = this.o.files.uri(sha256);
    if (!uri) return null;
    (this.usage ?? this.shownEarly).set(sha256, this.now());
    return { kind: 'local', uri };
  }

  /** The picture as a local file, downloading it first if needed (once, however many ask). */
  load(sha256: string): Promise<MediaState> {
    const local = this.peek(sha256);
    if (local) return Promise.resolve(local);
    if (this.missing.has(sha256)) return Promise.resolve({ kind: 'missing' });
    let p = this.inflight.get(sha256);
    if (!p) {
      p = this.limited(() => this.fetch(sha256)).finally(() => this.inflight.delete(sha256));
      this.inflight.set(sha256, p);
    }
    return p;
  }

  private async fetch(sha256: string): Promise<MediaState> {
    const local = this.peek(sha256);
    if (local) return local;
    const t = this.transport;
    if (!t) return { kind: 'unavailable' };
    let bytes: Uint8Array | null;
    try {
      bytes = await t.download(sha256);
    } catch {
      return { kind: 'unavailable' };
    }
    if (!bytes) {
      this.missing.add(sha256);
      return { kind: 'missing' };
    }
    // Stored under its hash: bytes that don't match it never get that name.
    if ((await this.o.sha256(bytes)) !== sha256) return { kind: 'unavailable' };
    await this.o.files.write(sha256, bytes);
    const usage = await this.loadUsage();
    usage.set(sha256, this.now());
    await this.evict(sha256);
    return this.peek(sha256) ?? { kind: 'unavailable' };
  }

  private loadUsage(): Promise<Map<string, number>> {
    this.usageLoading ??= (async () => {
      const saved = (await this.o.files.readUsage().catch(() => null)) ?? {};
      // Shown meanwhile (peeks before the first download or eviction) wins over what was saved.
      const usage = new Map([...Object.entries(saved), ...this.shownEarly]);
      this.shownEarly.clear();
      this.usage = usage;
      return usage;
    })();
    return this.usageLoading;
  }

  /**
   * Removes the least recently shown files until they fit `maxBytes` (never
   * `keep`, the one just downloaded), then saves when each was last shown.
   */
  async evict(keep?: string): Promise<void> {
    const usage = await this.loadUsage();
    const max = this.o.maxBytes ?? DEFAULT_MEDIA_MAX_BYTES;
    const stored = this.o.files.list();
    let total = stored.reduce((n, f) => n + f.bytes, 0);
    const oldest = stored
      .filter((f) => f.sha256 !== keep)
      .sort((a, b) => (usage.get(a.sha256) ?? 0) - (usage.get(b.sha256) ?? 0));
    for (const f of oldest) {
      if (total <= max) break;
      this.o.files.remove(f.sha256);
      usage.delete(f.sha256);
      total -= f.bytes;
    }
    const names = new Set(this.o.files.list().map((f) => f.sha256));
    for (const sha of usage.keys()) if (!names.has(sha)) usage.delete(sha);
    await this.o.files.writeUsage(Object.fromEntries(usage)).catch(() => undefined);
  }

  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    const max = this.o.concurrency ?? 3;
    while (this.active >= max) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}
