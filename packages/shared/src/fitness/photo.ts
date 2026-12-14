import { z } from 'zod';
import { PHOTO_CONTENT_TYPES } from './enums.js';

/**
 * Progress photo bytes: format checks by magic bytes and metadata stripping,
 * shared so the apps strip with exactly the code the server checks with.
 *
 * The server stores a photo under the sha256 of its bytes, and the synced
 * row names that hash, so the server never changes the bytes: an upload that
 * still carries metadata is refused (`422 photo_metadata`) rather than
 * re-stripped under a new hash. Clients run `stripPhotoMetadata` (or
 * re-encode) first, hash what it returns, then upload and sync the row.
 *
 * What counts as metadata:
 * - JPEG: every APPn segment except JFIF/JFXX (APP0), the ICC color profile
 *   (APP2 `ICC_PROFILE`) and Adobe's color transform (APP14 `Adobe`); so
 *   EXIF (with GPS) and XMP (APP1), MPF (APP2, with its secondary images'
 *   EXIF), IPTC (APP13) and the rest go. Comments (COM) and anything after
 *   the end-of-image marker go too.
 * - WebP: every RIFF chunk but the image ones (VP8, VP8L, VP8X, ALPH, ANIM,
 *   ANMF) and the ICC profile (ICCP); EXIF and XMP go, along with their
 *   VP8X flags. Bytes after the RIFF container go too.
 *
 * Pure: bytes in, bytes out (Uint8Array), no Node or browser APIs.
 */

export type PhotoContentType = (typeof PHOTO_CONTENT_TYPES)[number];

export class PhotoFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhotoFormatError';
  }
}

export interface StrippedPhoto {
  content_type: PhotoContentType;
  /** The image without its metadata; the input itself when there was none. */
  bytes: Uint8Array;
  /** What was removed (`APP1 Exif`, `COM`, `EXIF chunk`, …); empty when the image was already clean. */
  removed: string[];
  width: number;
  height: number;
}

/** The photo format by magic bytes, or null when it isn't JPEG or WebP. */
export function sniffPhotoType(b: Uint8Array): PhotoContentType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image/webp';
  return null;
}

/** Throws `PhotoFormatError` when the bytes aren't a well-formed JPEG or WebP. */
export function stripPhotoMetadata(b: Uint8Array): StrippedPhoto {
  const type = sniffPhotoType(b);
  if (type === 'image/jpeg') return stripJpeg(b);
  if (type === 'image/webp') return stripWebp(b);
  throw new PhotoFormatError('not a JPEG or WebP image');
}

// ── JPEG ──

const KEEP_APP: Record<number, readonly string[]> = {
  0xe0: ['JFIF\0', 'JFXX\0'],
  0xe2: ['ICC_PROFILE\0'],
  0xee: ['Adobe'],
};

function stripJpeg(b: Uint8Array): StrippedPhoto {
  const keep: [number, number][] = [[0, 2]];
  const removed: string[] = [];
  let pos = 2;
  let size: { width: number; height: number } | null = null;
  let scanned = false;
  for (;;) {
    if (pos >= b.length || b[pos] !== 0xff) throw new PhotoFormatError('JPEG: expected a marker');
    const start = pos;
    while (pos < b.length && b[pos] === 0xff) pos++; // fill bytes
    if (pos >= b.length) throw new PhotoFormatError('JPEG: truncated');
    const marker = b[pos++]!;
    if (marker === 0xd9) {
      keep.push([start, pos]);
      if (pos < b.length) removed.push('data after the end of the image');
      break;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      keep.push([start, pos]);
      continue;
    }
    if (pos + 2 > b.length) throw new PhotoFormatError('JPEG: truncated');
    const len = (b[pos]! << 8) | b[pos + 1]!;
    const end = pos + len;
    if (len < 2 || end > b.length) throw new PhotoFormatError('JPEG: a segment runs past the end');
    const payload = pos + 2;
    if (marker >= 0xe0 && marker <= 0xef) {
      const ids = KEEP_APP[marker] ?? [];
      if (ids.some((id) => ascii(b, payload, id.length) === id)) keep.push([start, end]);
      else removed.push(`APP${marker - 0xe0} ${label(b, payload, end)}`.trim());
      pos = end;
      continue;
    }
    if (marker === 0xfe) {
      removed.push('COM');
      pos = end;
      continue;
    }
    // SOF0–SOF15, less DHT (C4), JPG (C8) and DAC (CC): precision, height, width.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (len < 7) throw new PhotoFormatError('JPEG: short frame header');
      size = {
        height: (b[payload + 1]! << 8) | b[payload + 2]!,
        width: (b[payload + 3]! << 8) | b[payload + 4]!,
      };
    }
    keep.push([start, end]);
    pos = end;
    if (marker === 0xda) {
      // Entropy-coded data runs to the next marker that isn't a stuffed 0xFF00 or a restart.
      if (!size) throw new PhotoFormatError('JPEG: scan before the frame header');
      let i = pos;
      while (i < b.length) {
        if (b[i] !== 0xff) {
          i++;
          continue;
        }
        const next = b[i + 1];
        if (next === undefined) throw new PhotoFormatError('JPEG: truncated');
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) i += 2;
        else if (next === 0xff) i++;
        else break;
      }
      if (i >= b.length) throw new PhotoFormatError('JPEG: no end-of-image marker');
      keep.push([pos, i]);
      pos = i;
      scanned = true;
    }
  }
  if (!size || !scanned) throw new PhotoFormatError('JPEG: no image data');
  if (size.width === 0 || size.height === 0) throw new PhotoFormatError('JPEG: no image size');
  return { content_type: 'image/jpeg', bytes: removed.length ? join(b, keep) : b, removed, ...size };
}

/** A readable name for an APPn segment: its identifier, if it starts with one. */
function label(b: Uint8Array, from: number, to: number): string {
  let s = '';
  for (let i = from; i < Math.min(to, from + 16); i++) {
    const c = b[i]!;
    if (c === 0) break;
    if (c < 0x20 || c > 0x7e) return s;
    s += String.fromCharCode(c);
  }
  return s;
}

// ── WebP ──

const KEEP_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

function stripWebp(b: Uint8Array): StrippedPhoto {
  const riffEnd = 8 + le32(b, 4);
  if (riffEnd > b.length || riffEnd < 12) throw new PhotoFormatError('WebP: bad RIFF size');
  const removed: string[] = [];
  if (riffEnd < b.length) removed.push('data after the RIFF container');
  const keep: [number, number][] = [];
  let vp8x = -1;
  let size: { width: number; height: number } | null = null;
  let image = false;
  let pos = 12;
  while (pos < riffEnd) {
    if (pos + 8 > riffEnd) throw new PhotoFormatError('WebP: truncated chunk header');
    const fourcc = ascii(b, pos, 4);
    const len = le32(b, pos + 4);
    const data = pos + 8;
    const end = data + len + (len & 1);
    if (data + len > riffEnd) throw new PhotoFormatError('WebP: a chunk runs past the end');
    if (!KEEP_CHUNKS.has(fourcc)) {
      removed.push(`${fourcc.trim()} chunk`);
    } else {
      if (fourcc === 'VP8X') {
        if (len < 10) throw new PhotoFormatError('WebP: short VP8X chunk');
        vp8x = data;
        size = { width: 1 + le24(b, data + 4), height: 1 + le24(b, data + 7) };
      } else if (fourcc === 'VP8 ') {
        if (len < 10 || b[data + 3] !== 0x9d || b[data + 4] !== 0x01 || b[data + 5] !== 0x2a)
          throw new PhotoFormatError('WebP: bad VP8 frame');
        size ??= { width: le16(b, data + 6) & 0x3fff, height: le16(b, data + 8) & 0x3fff };
        image = true;
      } else if (fourcc === 'VP8L') {
        if (len < 5 || b[data] !== 0x2f) throw new PhotoFormatError('WebP: bad VP8L frame');
        const bits = le32(b, data + 1);
        size ??= { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
        image = true;
      } else if (fourcc === 'ANMF') {
        image = true;
      }
      keep.push([pos, Math.min(end, riffEnd)]);
    }
    pos = end;
  }
  if (!image || !size || size.width === 0 || size.height === 0)
    throw new PhotoFormatError('WebP: no image data');
  const flags = vp8x >= 0 ? b[vp8x]! : 0;
  if (flags & (VP8X_EXIF | VP8X_XMP)) removed.push('VP8X metadata flags');
  if (removed.length === 0) return { content_type: 'image/webp', bytes: b, removed, ...size };

  const body = join(b, keep);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12));
  out.set(body, 12);
  setLe32(out, 4, out.length - 8);
  if (vp8x >= 0) {
    // The VP8X chunk's flags byte at its new offset.
    let at = 12;
    for (const [s, e] of keep) {
      if (s + 8 === vp8x) {
        out[at + 8] = flags & ~(VP8X_EXIF | VP8X_XMP);
        break;
      }
      at += e - s;
    }
  }
  return { content_type: 'image/webp', bytes: out, removed, ...size };
}

// ── bytes ──

function ascii(b: Uint8Array, from: number, n: number): string {
  let s = '';
  for (let i = from; i < from + n && i < b.length; i++) s += String.fromCharCode(b[i]!);
  return s;
}
const le16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const le24 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const le32 = (b: Uint8Array, i: number) =>
  ((b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16)) + b[i + 3]! * 2 ** 24) >>> 0;
function setLe32(b: Uint8Array, i: number, v: number) {
  b[i] = v & 0xff;
  b[i + 1] = (v >>> 8) & 0xff;
  b[i + 2] = (v >>> 16) & 0xff;
  b[i + 3] = (v >>> 24) & 0xff;
}
function join(b: Uint8Array, ranges: [number, number][]): Uint8Array {
  const out = new Uint8Array(ranges.reduce((n, [s, e]) => n + e - s, 0));
  let at = 0;
  for (const [s, e] of ranges) {
    out.set(b.subarray(s, e), at);
    at += e - s;
  }
  return out;
}

// ── API (`/fitness/v1/photos`) ──

export const photoSha256 = z.string().regex(/^[0-9a-f]{64}$/, 'not a lowercase hex sha256');
export const photoParams = z.object({ sha256: photoSha256 });

export const photoUpload = z
  .object({
    sha256: photoSha256,
    content_type: z.enum(PHOTO_CONTENT_TYPES),
    size_bytes: z.number().int(),
    width: z.number().int(),
    height: z.number().int(),
    /** False when the account already had these bytes (a retried or repeated upload). */
    created: z.boolean(),
  })
  .meta({ id: 'FitnessPhotoUpload' });
export type PhotoUpload = z.infer<typeof photoUpload>;

/** One stored image in an export: rows name it by `blob_sha256`. */
export const exportedPhoto = z.object({
  sha256: photoSha256,
  content_type: z.enum(PHOTO_CONTENT_TYPES),
  size_bytes: z.number().int(),
  /** `GET` it with the same session. */
  url: z.string(),
});
