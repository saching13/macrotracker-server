import { createHash } from 'node:crypto';
import type { PhotoContentType } from '@macrotracker/shared';
import type { PhotoFiles } from '../src/files.ts';
import type { KeyValue } from '../src/kv.ts';
import { PhotoHttpError, PhotoNetworkError, type PhotoTransport } from '../src/transport.ts';

/* Fakes and generated images for the apps' photo tests. Never a real photo. */

/** sha256 hex, as the phone computes it (expo-crypto there). */
export const sha256 = async (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
export const sha256Sync = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

const bytes = (...parts: (number[] | Uint8Array | string)[]) => {
  const arrs = parts.map((p) =>
    typeof p === 'string' ? Uint8Array.from(p, (c) => c.charCodeAt(0)) : Uint8Array.from(p),
  );
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrs) {
    out.set(a, at);
    at += a.length;
  }
  return out;
};

const segment = (marker: number, payload: Uint8Array | string) => {
  const p = typeof payload === 'string' ? bytes(payload) : payload;
  return bytes([0xff, marker, (p.length + 2) >> 8, (p.length + 2) & 0xff], p);
};

/** An APP1 EXIF segment with a GPS tag in it (as a phone camera writes). */
export const EXIF_GPS = segment(0xe1, 'Exif\0\0MM\0*GPSLatitude 52.37N GPSLongitude 4.89E');

/** A small well-formed JPEG (as stripPhotoMetadata reads one), with optional metadata segments. */
export function jpeg({
  width = 1536,
  height = 2048,
  exif = false,
  seed = 1,
}: { width?: number; height?: number; exif?: boolean; seed?: number } = {}): Uint8Array {
  return bytes(
    [0xff, 0xd8],
    segment(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\0\0'),
    exif ? EXIF_GPS : [],
    segment(0xc0, bytes([8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0])),
    segment(0xda, bytes([1, 1, 0, 0, 63, 0])),
    [0x12, 0x34, seed & 0x7f, 0x56, 0xff, 0x00, 0x78],
    [0xff, 0xd9],
  );
}

/** Photo files in memory. */
export class MemoryFiles implements PhotoFiles {
  readonly map = new Map<string, Uint8Array>();
  writes: string[] = [];
  has = (sha: string) => this.map.has(sha);
  read = async (sha: string) => this.map.get(sha) ?? null;
  write = async (sha: string, b: Uint8Array) => {
    this.writes.push(sha);
    this.map.set(sha, b);
  };
  remove = (sha: string) => {
    this.map.delete(sha);
  };
  list = () => [...this.map.keys()];
  uri = (sha: string) => (this.map.has(sha) ? `file:///photos/${sha}` : null);
}

/** device_kv in memory (JSON round-trip, as SQLite stores it). */
export class MemoryKv implements KeyValue {
  readonly map = new Map<string, string>();
  async get<T>(key: string): Promise<T | null> {
    const v = this.map.get(key);
    return v === undefined ? null : (JSON.parse(v) as T);
  }
  async set(key: string, value: unknown) {
    this.map.set(key, JSON.stringify(value));
  }
  async delete(key: string) {
    this.map.delete(key);
  }
}

type Outcome = 'ok' | 'offline' | { status: number; code: string };

/**
 * The server's photo routes: stores what it's given (checking the hash, as
 * the server does), with scripted failures. `disabled`: PHOTOS_ENABLED=false
 * (no route, 404 `not_found`).
 */
export class FakePhotoServer implements PhotoTransport {
  readonly stored = new Map<string, { bytes: Uint8Array; type: PhotoContentType }>();
  readonly calls: string[] = [];
  /** Outcomes for the next uploads, in order (then 'ok'). */
  readonly next: Outcome[] = [];
  disabled = false;
  offline = false;

  async upload(sha: string, b: Uint8Array, type: PhotoContentType) {
    this.calls.push(`PUT ${sha.slice(0, 8)}`);
    const o = this.next.shift() ?? 'ok';
    if (this.offline || o === 'offline') throw new PhotoNetworkError();
    if (this.disabled) throw new PhotoHttpError(404, 'not_found', 'No route');
    if (o !== 'ok') throw new PhotoHttpError(o.status, o.code, o.code);
    if (sha256Sync(b) !== sha) throw new PhotoHttpError(422, 'hash_mismatch', 'hash');
    this.stored.set(sha, { bytes: b, type });
  }

  async download(sha: string) {
    this.calls.push(`GET ${sha.slice(0, 8)}`);
    if (this.offline) throw new PhotoNetworkError();
    if (this.disabled) throw new PhotoHttpError(404, 'not_found', 'No route');
    return this.stored.get(sha)?.bytes ?? null;
  }

  async exists(sha: string) {
    this.calls.push(`HEAD ${sha.slice(0, 8)}`);
    if (this.offline) throw new PhotoNetworkError();
    return !this.disabled && this.stored.has(sha);
  }
}
