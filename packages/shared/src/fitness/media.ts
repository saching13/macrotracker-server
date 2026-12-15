import { z } from 'zod';
import { PhotoFormatError, stripPhotoMetadata } from './photo.js';

/**
 * Exercise media: pictures (and later GIFs and videos) of catalog exercises,
 * listed on each `CatalogExercise` (and `FitExercise`) as `media`. Reference
 * data like the catalog itself: the files are served by sha256 from
 * `GET /fitness/v1/catalog/media/{sha256}` to any signed-in caller, and never
 * live in git (see docs/fitness-server-plan.md, "Exercise media").
 *
 * Adding a kind, role or source is a data change plus a value here: the
 * server, web and phone render by `kind` (`image` and `gif` as pictures,
 * `video` as a video) and order by `role`.
 */

/** How a client shows it. */
export const MEDIA_KINDS = ['image', 'gif', 'video'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/**
 * What it shows: `start` and `end` are the two positions of a movement (the
 * clients alternate them as a two-frame animation); `demo` is a whole
 * movement (a GIF or video).
 */
export const MEDIA_ROLES = ['start', 'end', 'demo'] as const;
export type MediaRole = (typeof MEDIA_ROLES)[number];

/**
 * Where it came from. `free-exercise-db` is seeded by migration and fetched
 * by `make catalog-media`; `local` is the server owner's own files
 * (`make catalog-media-local`). A new licensed source is a new value here and
 * in MEDIA_SOURCE_LICENSES.
 */
export const MEDIA_SOURCES = ['free-exercise-db', 'local'] as const;
export type MediaSource = (typeof MEDIA_SOURCES)[number];

/**
 * The license every file of a source carries; null when each file names its
 * own (`local`: the owner's text, by default LOCAL_MEDIA_LICENSE).
 */
export const MEDIA_SOURCE_LICENSES: Record<MediaSource, string | null> = {
  'free-exercise-db': 'Unlicense',
  local: null,
};

export const LOCAL_MEDIA_LICENSE = 'owner-supplied, not redistributed';

export const MEDIA_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
] as const;
export type MediaContentType = (typeof MEDIA_CONTENT_TYPES)[number];

export const mediaSha256 = z.string().regex(/^[0-9a-f]{64}$/, 'not a lowercase hex sha256');

export const exerciseMedia = z
  .object({
    kind: z.enum(MEDIA_KINDS),
    role: z.enum(MEDIA_ROLES),
    /** The file's sha256 (lowercase hex): `GET /fitness/v1/catalog/media/{sha256}`. Never changes. */
    sha256: mediaSha256,
    content_type: z.enum(MEDIA_CONTENT_TYPES),
    /** Pixels; null when unknown (videos). */
    width: z.int().positive().nullable(),
    height: z.int().positive().nullable(),
    bytes: z.int().positive(),
    source: z.enum(MEDIA_SOURCES),
    license: z.string().min(1).max(200),
    /** Who made it, when the source names someone (a local file's manifest `source`). */
    attribution: z.string().max(200).nullable(),
    /** Where it is in its source (`3_4_Sit-Up/0.jpg`), for reference only. */
    path: z.string().max(300),
  })
  .meta({ id: 'ExerciseMedia' });
export type ExerciseMedia = z.infer<typeof exerciseMedia>;

export const catalogMediaParams = z.object({ sha256: mediaSha256 });

export function mediaKindOf(type: MediaContentType): MediaKind {
  if (type === 'image/gif') return 'gif';
  if (type.startsWith('video/')) return 'video';
  return 'image';
}

const ROLE_ORDER = new Map<string, number>(MEDIA_ROLES.map((r, i) => [r, i]));

/** Media in display order: by role (start, end, demo), keeping the given order otherwise. */
export function sortMedia<T extends { role: string }>(media: readonly T[]): T[] {
  return media
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (ROLE_ORDER.get(a.m.role) ?? 99) - (ROLE_ORDER.get(b.m.role) ?? 99) || a.i - b.i)
    .map(({ m }) => m);
}

/** The two frames clients alternate (start, then end), when an exercise has both as pictures. */
export function mediaFrames<T extends { role: string; kind: string }>(media: readonly T[]): T[] {
  const pic = (role: string) => media.find((m) => m.role === role && m.kind !== 'video');
  const start = pic('start');
  const end = pic('end');
  return start && end ? [start, end] : start ? [start] : end ? [end] : [];
}

/**
 * The first still picture, for a thumbnail; null when there is none (clients
 * show a still placeholder). Never a GIF: lists don't animate (reduced motion).
 */
export function mediaThumbnail<T extends { role: string; kind: string }>(media: readonly T[]): T | null {
  const still = (m: T) => m.kind === 'image';
  return mediaFrames(media).find(still) ?? media.find(still) ?? null;
}

/**
 * Who to credit for an exercise's media, once per source and author: built
 * from every listed file, so it doesn't change with the frame on show. A
 * local file names its license, after its attribution or the owner.
 */
export function mediaCredits(
  media: readonly Pick<ExerciseMedia, 'source' | 'attribution' | 'license'>[],
): string[] {
  const out = new Set<string>();
  for (const m of media) {
    if (m.source === 'free-exercise-db') out.add('free-exercise-db (public domain)');
    else if (m.attribution) out.add(`${m.attribution} (${m.license})`);
    else out.add(`this server’s owner (${m.license})`);
  }
  return [...out];
}

// ── Files ──

function ascii(b: Uint8Array, from: number, n: number): string {
  let s = '';
  for (let i = from; i < from + n && i < b.length; i++) s += String.fromCharCode(b[i]!);
  return s;
}

/** ISO base media brands that mean an MP4 video a browser or phone plays. */
const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'dash',
  'M4V ',
  'M4VH',
  'M4VP',
  'mmp4',
  'msnv',
]);
/**
 * Major brands of other ISO base media files, which list MP4 brands too: HEIF
 * and AVIF pictures, QuickTime, 3GPP and audio-only MPEG-4.
 */
const NOT_MP4 = /^(hei[cmsx]|hev[cmsx]|mif1|msf1|avi[fs]|qt {2}|3g[p2]|M4[ABP] )/;

/** An MP4 by its ftyp box: an MP4 major or compatible brand, and not one of the look-alikes. */
function isMp4(b: Uint8Array): boolean {
  if (b.length < 16 || ascii(b, 4, 4) !== 'ftyp') return false;
  const size = be32(b, 0);
  if (size < 16) return false;
  const major = ascii(b, 8, 4);
  if (NOT_MP4.test(major)) return false;
  const brands = [major];
  for (let i = 16; i + 4 <= Math.min(size, b.length); i += 4) brands.push(ascii(b, i, 4));
  return brands.some((x) => MP4_BRANDS.has(x));
}

/** The media format by magic bytes, or null when it isn't one of MEDIA_CONTENT_TYPES. */
export function sniffMediaType(b: Uint8Array): MediaContentType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && ascii(b, 0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image/webp';
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'image/gif';
  if (isMp4(b)) return 'video/mp4';
  // EBML, with the "webm" DocType early in its header.
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    if (ascii(b, 0, Math.min(b.length, 64)).includes('webm')) return 'video/webm';
  }
  return null;
}

export interface PreparedMedia {
  content_type: MediaContentType;
  /** The file to store: metadata stripped for JPEG and WebP, as given otherwise. */
  bytes: Uint8Array;
  /** What was stripped (see stripPhotoMetadata). */
  removed: string[];
  width: number | null;
  height: number | null;
}

export class MediaFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaFormatError';
  }
}

const be32 = (b: Uint8Array, i: number) =>
  ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const le16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);

/**
 * Checks a media file by its magic bytes and gets it ready to store: JPEG and
 * WebP lose their metadata (EXIF, GPS, XMP, …; the photo stripper), and
 * pictures get their size. PNG, GIF and video are stored as they are.
 * Throws MediaFormatError for anything else, or a malformed picture.
 */
export function prepareMedia(b: Uint8Array): PreparedMedia {
  const type = sniffMediaType(b);
  if (!type) throw new MediaFormatError('not a JPEG, PNG, WebP, GIF, MP4 or WebM file');
  if (type === 'image/jpeg' || type === 'image/webp') {
    try {
      const s = stripPhotoMetadata(b);
      return { content_type: type, bytes: s.bytes, removed: s.removed, width: s.width, height: s.height };
    } catch (err) {
      if (err instanceof PhotoFormatError) throw new MediaFormatError(err.message);
      throw err;
    }
  }
  if (type === 'image/png') {
    if (b.length < 24 || ascii(b, 12, 4) !== 'IHDR') throw new MediaFormatError('PNG: no IHDR');
    return size(type, b, be32(b, 16), be32(b, 20));
  }
  if (type === 'image/gif') {
    if (b.length < 10) throw new MediaFormatError('GIF: truncated');
    return size(type, b, le16(b, 6), le16(b, 8));
  }
  return { content_type: type, bytes: b, removed: [], width: null, height: null };
}

function size(type: MediaContentType, b: Uint8Array, width: number, height: number): PreparedMedia {
  if (width <= 0 || height <= 0) throw new MediaFormatError(`${type}: no size`);
  return { content_type: type, bytes: b, removed: [], width, height };
}

/** File extensions a local media file may have, and the types each may hold. Look up with mediaExtensionType. */
export const MEDIA_EXTENSIONS: Readonly<Record<string, MediaContentType>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

/** The type a file extension may hold; undefined for any other name (`constructor` included). */
export function mediaExtensionType(ext: string): MediaContentType | undefined {
  return Object.hasOwn(MEDIA_EXTENSIONS, ext) ? MEDIA_EXTENSIONS[ext] : undefined;
}

/** The largest file of each kind `make catalog-media-local` accepts. */
export const MEDIA_MAX_BYTES: Record<MediaKind, number> = {
  image: 10 * 1024 * 1024,
  gif: 20 * 1024 * 1024,
  video: 50 * 1024 * 1024,
};
