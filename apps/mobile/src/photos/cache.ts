import type { PhotoContentType } from '@macrotracker/shared';
import type { PhotoFiles, Sha256 } from './files';
import { PhotoHttpError, type PhotoTransport } from './transport';

/*
 * Photos taken on other devices: downloaded with the session's token
 * (authenticated GET) the first time they're shown, checked against their
 * hash, and kept in the same local files as this phone's own photos.
 * <Image> only ever gets a local `file://` URI, never a server URL.
 *
 * And the other way: viewing one of this phone's photos that the server
 * doesn't have (it was never uploaded, or the server lost it) queues it for
 * upload again. Checked once per photo per app run.
 */

export type ImageState =
  | { kind: 'local'; uri: string }
  | { kind: 'loading' }
  /** The server doesn't have it yet (the phone that took it hasn't uploaded it). */
  | { kind: 'not_uploaded' }
  /** Signed out, photos off on the server, or offline. */
  | { kind: 'unavailable'; message: string };

export interface PhotoCacheOptions {
  files: PhotoFiles;
  sha256: Sha256;
  /** Downloads at once, at most. */
  concurrency?: number;
  /** Queues one of this phone's images for upload again. */
  reupload?: (sha256: string, contentType: PhotoContentType) => Promise<void>;
  /** Whether an image is already waiting in the upload queue. */
  queued?: (sha256: string) => boolean;
}

export class PhotoCache {
  private transport: PhotoTransport | null = null;
  private readonly inflight = new Map<string, Promise<ImageState>>();
  private readonly checked = new Set<string>();
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly o: PhotoCacheOptions) {}

  setTransport(t: PhotoTransport | null): void {
    this.transport = t;
  }

  /** The image's local state right now, without fetching anything. */
  peek(sha256: string): ImageState | null {
    const uri = this.o.files.uri(sha256);
    return uri ? { kind: 'local', uri } : null;
  }

  /** The image as a local file, downloading it first if needed (once, however many ask). */
  load(sha256: string): Promise<ImageState> {
    const local = this.peek(sha256);
    if (local) return Promise.resolve(local);
    let p = this.inflight.get(sha256);
    if (!p) {
      p = this.limited(() => this.fetch(sha256)).finally(() => this.inflight.delete(sha256));
      this.inflight.set(sha256, p);
    }
    return p;
  }

  private async fetch(sha256: string): Promise<ImageState> {
    const local = this.peek(sha256);
    if (local) return local;
    const t = this.transport;
    if (!t) return { kind: 'unavailable', message: 'Sign in to see photos taken on other devices.' };
    let bytes: Uint8Array | null;
    try {
      bytes = await t.download(sha256);
    } catch (e) {
      if (e instanceof PhotoHttpError && e.status === 404) {
        return { kind: 'unavailable', message: 'Photos are switched off on this server.' };
      }
      return { kind: 'unavailable', message: 'Couldn’t download this photo. Check the connection.' };
    }
    if (!bytes) return { kind: 'not_uploaded' };
    // Stored under its hash: bytes that don't match it never get that name.
    if ((await this.o.sha256(bytes)) !== sha256) {
      return { kind: 'unavailable', message: 'The downloaded photo was damaged. Try again later.' };
    }
    await this.o.files.write(sha256, bytes);
    return this.peek(sha256) ?? { kind: 'unavailable', message: 'Couldn’t save this photo.' };
  }

  /**
   * For a photo being viewed that this phone has: when the server doesn't
   * have it (and it isn't already queued), queue it for upload again.
   * Resolves true when it was queued.
   */
  async verifyUploaded(sha256: string, contentType: PhotoContentType): Promise<boolean> {
    const t = this.transport;
    if (!t || !this.o.reupload || this.checked.has(sha256)) return false;
    if (!this.o.files.has(sha256) || this.o.queued?.(sha256)) return false;
    this.checked.add(sha256);
    let there: boolean;
    try {
      there = await t.exists(sha256);
    } catch {
      this.checked.delete(sha256); // offline: ask again next time
      return false;
    }
    if (there) return false;
    await this.o.reupload(sha256, contentType);
    return true;
  }

  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    const max = this.o.concurrency ?? 2;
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
