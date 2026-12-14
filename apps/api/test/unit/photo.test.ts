import { PhotoFormatError, sniffPhotoType, stripPhotoMetadata } from '@macrotracker/shared';
import { describe, expect, it } from 'vitest';
import { EXIF_GPS, jpeg, webp } from '../fixtures/photos.js';

const seg = (marker: number, text: string) => {
  const p = Buffer.from(text, 'latin1');
  return Buffer.concat([Buffer.from([0xff, marker, (p.length + 2) >> 8, (p.length + 2) & 0xff]), p]);
};

describe('stripPhotoMetadata: JPEG', () => {
  it('leaves a clean image alone and reads its size', () => {
    const img = jpeg({ width: 1080, height: 1440 });
    const out = stripPhotoMetadata(img);
    expect(out).toMatchObject({ content_type: 'image/jpeg', removed: [], width: 1080, height: 1440 });
    expect(Buffer.from(out.bytes).equals(img)).toBe(true);
  });

  it('keeps JFIF, the ICC profile and Adobe color data', () => {
    const img = jpeg({
      extra: [seg(0xe2, 'ICC_PROFILE\0\x01\x01profile'), seg(0xee, 'Adobe\0d\0\0\0\0\x01')],
    });
    expect(stripPhotoMetadata(img).removed).toEqual([]);
  });

  it('removes EXIF (GPS), XMP, MPF, IPTC, comments and trailing data, and the result is clean', () => {
    const clean = jpeg();
    const dirty = jpeg({
      extra: [
        EXIF_GPS,
        seg(0xe1, 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>'),
        seg(0xe2, 'MPF\0II*\0'),
        seg(0xed, 'Photoshop 3.0\0IPTC'),
        seg(0xfe, 'shot at home'),
      ],
      trailer: Buffer.from('second image with its own EXIF'),
    });
    const out = stripPhotoMetadata(dirty);
    expect(out.removed).toEqual([
      'APP1 Exif',
      'APP1 http://ns.adobe.',
      'APP2 MPF',
      'APP13 Photoshop 3.0',
      'COM',
      'data after the end of the image',
    ]);
    expect(Buffer.from(out.bytes).equals(clean)).toBe(true);
    expect(stripPhotoMetadata(out.bytes).removed).toEqual([]);
  });

  it('refuses what isn’t a well-formed JPEG', () => {
    const img = jpeg();
    for (const bad of [
      img.subarray(0, img.length - 2), // no end-of-image
      img.subarray(0, 40), // cut inside a segment
      Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from([0xff, 0xd9])]), // no frame or scan
      Buffer.from('GIF89a......'),
    ]) {
      expect(() => stripPhotoMetadata(bad)).toThrow(PhotoFormatError);
    }
  });
});

describe('stripPhotoMetadata: WebP', () => {
  it('reads a clean lossless image', () => {
    const img = webp({ width: 640, height: 480 });
    expect(stripPhotoMetadata(img)).toMatchObject({
      content_type: 'image/webp',
      removed: [],
      width: 640,
      height: 480,
    });
  });

  it('drops the EXIF chunk and its VP8X flag, fixing the RIFF size', () => {
    const out = stripPhotoMetadata(webp({ width: 10, height: 20, exif: true }));
    expect(out.removed).toEqual(['EXIF chunk', 'VP8X metadata flags']);
    expect({ width: out.width, height: out.height }).toEqual({ width: 10, height: 20 });
    const b = Buffer.from(out.bytes);
    expect(b.readUInt32LE(4)).toBe(b.length - 8);
    expect(b.includes(Buffer.from('EXIF'))).toBe(false);
    expect(b[20]! & 0x08).toBe(0);
    expect(stripPhotoMetadata(b).removed).toEqual([]);
  });
});

describe('sniffPhotoType', () => {
  it('goes by magic bytes', () => {
    expect(sniffPhotoType(jpeg())).toBe('image/jpeg');
    expect(sniffPhotoType(webp())).toBe('image/webp');
    expect(sniffPhotoType(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'))).toBeNull();
  });
});
