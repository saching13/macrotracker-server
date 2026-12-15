import { createHash } from 'node:crypto';

const seg = (marker: number, payload: Uint8Array | string) => {
  const p = typeof payload === 'string' ? Buffer.from(payload, 'latin1') : Buffer.from(payload);
  const head = Buffer.from([0xff, marker, (p.length + 2) >> 8, (p.length + 2) & 0xff]);
  return Buffer.concat([head, p]);
};

/** EXIF with a GPS IFD pointer, as a phone camera writes it (enough to be recognized). */
export const EXIF_GPS = seg(
  0xe1,
  'Exif\0\0MM\0*\0\0\0\x08\0\x01\x88\x25\0\x04\0\0\0\x01\0\0\0\x1aGPS 37.7749N 122.4194W',
);

/**
 * A structurally valid baseline JPEG declaring the given size (the scan
 * data is a stub: the checks only walk the structure). `extra` segments
 * go after APP0, `trailer` after the end-of-image marker. `seed` varies the
 * bytes (and so the hash).
 */
export function jpeg(
  opts: {
    width?: number;
    height?: number;
    extra?: Buffer[];
    trailer?: Buffer;
    seed?: number;
    pad?: number;
  } = {},
): Buffer {
  const { width = 1, height = 1, extra = [], trailer, seed = 0, pad = 0 } = opts;
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\0\0'),
    ...extra,
    seg(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 1 + (seed % 200))])),
    seg(0xc0, Buffer.from([8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0])),
    seg(0xc4, Buffer.concat([Buffer.from([0x00, 1]), Buffer.alloc(15), Buffer.from([0])])),
    seg(0xc4, Buffer.concat([Buffer.from([0x10, 1]), Buffer.alloc(15), Buffer.from([0])])),
    seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    // Entropy-coded data, with a stuffed 0xFF00 and a restart marker to skip over.
    Buffer.from([0x3f, 0xff, 0x00, 0xff, 0xd0, 0x3f]),
    Buffer.alloc(pad, 0x3f),
    Buffer.from([0xff, 0xd9]),
    ...(trailer ? [trailer] : []),
  ]);
}

const chunk = (fourcc: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
};

/** A WebP (lossless VP8L header) of the given size, optionally with an EXIF chunk and its VP8X flag. */
export function webp(opts: { width?: number; height?: number; exif?: boolean } = {}): Buffer {
  const { width = 2, height = 3, exif = false } = opts;
  const bits = (width - 1) | ((height - 1) << 14);
  const vp8l = Buffer.alloc(9);
  vp8l[0] = 0x2f;
  vp8l.writeUInt32LE(bits >>> 0, 1);
  const chunks = [chunk('VP8L', vp8l)];
  if (exif) {
    const x = Buffer.alloc(10);
    x[0] = 0x08;
    x.writeUIntLE(width - 1, 4, 3);
    x.writeUIntLE(height - 1, 7, 3);
    chunks.unshift(chunk('VP8X', x));
    chunks.push(chunk('EXIF', Buffer.from('MM\0*GPS', 'latin1')));
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length + 4, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

export const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

// ── Other exercise media formats (tiny, generated: never downloaded) ──

/** A PNG header with its IHDR (as prepareMedia reads one). */
export function png(width = 4, height = 3): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(13);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    len,
    Buffer.from('IHDR'),
    ihdr,
    Buffer.alloc(4),
    Buffer.alloc(4),
    Buffer.from('IEND'),
    Buffer.alloc(4),
  ]);
}

/** A one-frame GIF89a. */
export function gif(width = 2, height = 2): Buffer {
  const head = Buffer.from('GIF89a\0\0\0\0\x80\0\0', 'latin1');
  head.writeUInt16LE(width, 6);
  head.writeUInt16LE(height, 8);
  return Buffer.concat([
    head,
    Buffer.from([0, 0, 0, 0xff, 0xff, 0xff]),
    Buffer.from([0x2c, 0, 0, 0, 0, width, 0, height, 0, 0, 2, 2, 0x44, 0x01, 0, 0x3b]),
  ]);
}

/** The start of an MP4 (its ftyp box). */
export const mp4 = (): Buffer =>
  Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom\0\0\x02\0isomiso2', 'latin1')]);

/** The start of a WebM (an EBML header naming the webm DocType). */
export const webm = (): Buffer =>
  Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84]), Buffer.from('webm')]);
