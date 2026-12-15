import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
  existsSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ExerciseMedia,
  LOCAL_MEDIA_LICENSE,
  MediaFormatError,
  mediaFrames,
  mediaThumbnail,
  prepareMedia,
  sniffMediaType,
  sortMedia,
} from '@macrotracker/shared';
import { describe, expect, it } from 'vitest';
import {
  buildManifest,
  isStored,
  LocalMediaError,
  manifestJson,
  missingFiles,
  readTar,
  scanLocal,
  storeFromTar,
  writeLocal,
} from '../../scripts/catalog-media-lib.js';
import {
  CatalogMediaStore,
  localMediaIndex,
  mediaManifest,
  mergeMedia,
  parseSeededMedia,
} from '../../src/services/catalog-media.js';
import { EXIF_GPS, gif, jpeg, mp4, png, sha256, webm, webp } from '../fixtures/photos.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'mt-media-'));

/** A ustar archive (GitHub's layout: everything under `<repo>-<commit>/`), optionally with pax paths. */
function tar(files: [string, Uint8Array][], { pax = false } = {}): Uint8Array {
  const blocks: Buffer[] = [];
  const header = (name: string, size: number, type: string) => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0, 'utf8');
    h.write('0000644\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(size.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136);
    h.write(type, 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    h.fill(32, 148, 156);
    let sum = 0;
    for (const x of h) sum += x;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    return h;
  };
  const pad = (b: Uint8Array) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
  for (const [path, data] of files) {
    const full = `free-exercise-db-abc/${path}`;
    if (pax) {
      const rec = ` path=${full}\n`;
      const line = `${rec.length + String(rec.length).length + 1}${rec}`;
      blocks.push(header('PaxHeader', line.length, 'x'), pad(Buffer.from(line)));
      blocks.push(header('ignored-short-name', data.length, '0'), pad(data));
    } else {
      blocks.push(header(full, data.length, '0'), pad(data));
    }
  }
  blocks.push(header('free-exercise-db-abc/link', 0, '2'));
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

const A0 = jpeg({ width: 850, height: 567, seed: 1 });
const A1 = jpeg({ width: 850, height: 567, seed: 2, extra: [EXIF_GPS] });
const source = [
  {
    id: 'A',
    name: 'A',
    force: null,
    equipment: null,
    primaryMuscles: [],
    secondaryMuscles: [],
    instructions: [],
    category: 'strength',
    images: ['A/0.jpg', 'A/1.jpg'],
  },
  {
    id: 'B',
    name: 'B',
    force: null,
    equipment: null,
    primaryMuscles: [],
    secondaryMuscles: [],
    instructions: [],
    category: 'strength',
    images: [],
  },
];
const PIN = { repository: 'x/y', commit: 'a'.repeat(40), license: 'Unlicense' };

describe('media formats (shared)', () => {
  it('knows each type by its magic bytes, whatever its name says', () => {
    expect(sniffMediaType(jpeg())).toBe('image/jpeg');
    expect(sniffMediaType(png())).toBe('image/png');
    expect(sniffMediaType(webp())).toBe('image/webp');
    expect(sniffMediaType(gif())).toBe('image/gif');
    expect(sniffMediaType(mp4())).toBe('video/mp4');
    expect(sniffMediaType(webm())).toBe('video/webm');
    expect(sniffMediaType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffMediaType(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x84]))).toBeNull(); // EBML, not webm
  });

  it('strips JPEG and WebP metadata and reads picture sizes', () => {
    const j = prepareMedia(jpeg({ width: 10, height: 20, extra: [EXIF_GPS] }));
    expect(j).toMatchObject({ content_type: 'image/jpeg', removed: ['APP1 Exif'], width: 10, height: 20 });
    expect(Buffer.from(j.bytes).includes(Buffer.from('GPS'))).toBe(false);
    expect(prepareMedia(webp({ exif: true })).removed.length).toBeGreaterThan(0);
    expect(prepareMedia(png(4, 3))).toMatchObject({ width: 4, height: 3, removed: [] });
    expect(prepareMedia(gif(2, 5))).toMatchObject({ content_type: 'image/gif', width: 2, height: 5 });
    expect(prepareMedia(mp4())).toMatchObject({ content_type: 'video/mp4', width: null, height: null });
    expect(() => prepareMedia(Buffer.from('hello'))).toThrow(MediaFormatError);
    expect(() => prepareMedia(Buffer.from([0xff, 0xd8, 0xff, 0x00]))).toThrow(MediaFormatError);
  });

  it('orders by role and picks the two frames and a thumbnail', () => {
    const m = (role: string, kind = 'image') => ({ role, kind });
    expect(sortMedia([m('demo'), m('end'), m('start')]).map((x) => x.role)).toEqual(['start', 'end', 'demo']);
    expect(mediaFrames([m('end'), m('start'), m('demo', 'video')]).map((x) => x.role)).toEqual([
      'start',
      'end',
    ]);
    expect(mediaFrames([m('end')]).map((x) => x.role)).toEqual(['end']);
    expect(mediaThumbnail([m('demo', 'video')])).toBeNull();
    // Never a GIF (lists don't animate): the first still, or nothing.
    expect(mediaThumbnail([m('demo', 'gif')])).toBeNull();
    expect(mediaThumbnail([m('start', 'gif'), m('end'), m('demo', 'gif')])).toEqual(m('end'));
    expect(mediaThumbnail([m('demo', 'image')])).toEqual(m('demo', 'image'));
  });

  it('knows an MP4 by its ftyp brands, not HEIC, AVIF, QuickTime or 3GP', () => {
    const ftyp = (major: string, ...compatible: string[]) => {
      const body = Buffer.from(major + '\0\0\0\0' + compatible.join(''), 'latin1');
      const size = Buffer.alloc(4);
      size.writeUInt32BE(8 + body.length);
      return Buffer.concat([size, Buffer.from('ftyp'), body, Buffer.alloc(16)]);
    };
    for (const major of ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'dash', 'M4V ']) {
      expect(sniffMediaType(ftyp(major)), major).toBe('video/mp4');
    }
    // A major brand we don't know, with an MP4 one compatible.
    expect(sniffMediaType(ftyp('XAVC', 'mp42', 'iso2'))).toBe('video/mp4');
    expect(sniffMediaType(ftyp('heic', 'mif1', 'heic'))).toBeNull();
    expect(sniffMediaType(ftyp('mif1', 'heic', 'iso8'))).toBeNull();
    expect(sniffMediaType(ftyp('avif', 'avif', 'mif1', 'miaf', 'MA1B', 'iso8', 'mp42'))).toBeNull();
    expect(sniffMediaType(ftyp('qt  ', 'qt  '))).toBeNull();
    expect(sniffMediaType(ftyp('3gp5', '3gp5', 'isom'))).toBeNull();
    expect(sniffMediaType(ftyp('3g2a', '3g2a'))).toBeNull();
    expect(sniffMediaType(ftyp('M4A ', 'M4A ', 'mp42', 'isom'))).toBeNull();
    // No MP4 brand at all, a box too short to hold one, a brand past the box's end.
    expect(sniffMediaType(ftyp('abcd', 'efgh'))).toBeNull();
    expect(sniffMediaType(Buffer.from('\0\0\0\x08ftypisom', 'latin1'))).toBeNull();
    const cut = ftyp('abcd', 'efgh', 'isom');
    cut.writeUInt32BE(20, 0);
    expect(sniffMediaType(cut)).toBeNull();
  });
});

describe('free-exercise-db media', () => {
  it('reads the files of a tar archive (ustar and pax paths), skipping links', () => {
    for (const pax of [false, true]) {
      const got = [
        ...readTar(
          tar(
            [
              ['exercises/A/0.jpg', A0],
              ['README.md', Buffer.from('hi')],
            ],
            { pax },
          ),
        ),
      ];
      expect(got.map((e) => e.path)).toEqual(['exercises/A/0.jpg', 'README.md']);
      expect(Buffer.from(got[0]!.data).equals(A0)).toBe(true);
    }
    const bad = Buffer.from(tar([['x', A0]]));
    bad[0] = 0x41;
    expect(() => [...readTar(bad)]).toThrow(/checksum/);
  });

  it('builds the manifest from the exercises’ images: source and stored hashes, sizes', () => {
    const files = new Map([
      ['exercises/A/0.jpg', A0],
      ['exercises/A/1.jpg', A1],
    ]);
    const m = buildManifest(source, files, PIN);
    expect(mediaManifest.parse(m)).toEqual(m);
    expect(m.files.map((f) => f.path)).toEqual(['A/0.jpg', 'A/1.jpg']);
    expect(m.files[0]).toMatchObject({
      source_sha256: sha256(A0),
      sha256: sha256(A0),
      width: 850,
      height: 567,
    });
    // The EXIF one is stored stripped, under the stripped bytes' hash.
    expect(m.files[1]!.source_sha256).toBe(sha256(A1));
    expect(m.files[1]!.sha256).not.toBe(sha256(A1));
    expect(m.total_bytes).toBe(m.files[0]!.bytes + m.files[1]!.bytes);
    expect(JSON.parse(manifestJson(m))).toEqual(m);
    expect(() => buildManifest(source, new Map(), PIN)).toThrow(/isn't in the download/);
    expect(() =>
      buildManifest(source, new Map([...files, ['exercises/A/1.jpg', Buffer.from('x')]]), PIN),
    ).toThrow(/A\/1\.jpg/);
  });

  it('stores the manifest’s files from a download, checked, and is idempotent', () => {
    const files = new Map([
      ['exercises/A/0.jpg', A0],
      ['exercises/A/1.jpg', A1],
    ]);
    const m = buildManifest(source, files, PIN);
    const store = tmp();
    expect(missingFiles(store, m)).toHaveLength(2);
    const archive = tar([...files]);
    expect(storeFromTar(store, archive, missingFiles(store, m))).toMatchObject({ stored: 2 });
    expect(missingFiles(store, m)).toEqual([]);
    expect(missingFiles(store, m, true)).toEqual([]);
    const stored = readFileSync(join(store, 'sha256', m.files[1]!.sha256));
    expect(stored.includes(Buffer.from('GPS'))).toBe(false);

    // A damaged file is found by --verify and fetched again.
    writeFileSync(join(store, 'sha256', m.files[0]!.sha256), Buffer.alloc(m.files[0]!.bytes));
    expect(missingFiles(store, m)).toEqual([]);
    expect(missingFiles(store, m, true).map((f) => f.path)).toEqual(['A/0.jpg']);

    // A download that doesn't match stores nothing.
    const other = tar([
      ['exercises/A/0.jpg', jpeg({ seed: 9 })],
      ['exercises/A/1.jpg', A1],
    ]);
    const fresh = tmp();
    expect(() => storeFromTar(fresh, other, m.files)).toThrow(/doesn't match the manifest/);
    expect(existsSync(join(fresh, 'sha256'))).toBe(false);
    expect(() => storeFromTar(fresh, tar([['exercises/A/0.jpg', A0]]), m.files)).toThrow(
      /isn't in the download/,
    );
  });

  it('matches the committed manifest’s shape', () => {
    const committed = mediaManifest.parse(
      JSON.parse(
        readFileSync(
          new URL('../../../../fixtures/fitness/free-exercise-db/media-manifest.json', import.meta.url),
          'utf8',
        ),
      ),
    );
    expect(committed.commit).toBe('583f22e9361376e76762d4bb95129254717a6cb5');
    expect(committed.files.length).toBeGreaterThan(1700);
    expect(manifestJson(committed)).toBe(
      readFileSync(
        new URL('../../../../fixtures/fitness/free-exercise-db/media-manifest.json', import.meta.url),
        'utf8',
      ),
    );
  });
});

describe('local media', () => {
  const ids = new Set(['A', 'B']);
  function dir(files: Record<string, Uint8Array | string>): string {
    const d = tmp();
    for (const [rel, data] of Object.entries(files)) {
      mkdirSync(join(d, rel, '..'), { recursive: true });
      writeFileSync(join(d, rel), data);
    }
    return d;
  }

  it('registers <id>/<role>.<ext> files, stripped and hashed, with the owner’s license', () => {
    const d = dir({
      'A/start.jpg': jpeg({ width: 30, height: 20, extra: [EXIF_GPS] }),
      'A/end.png': png(30, 20),
      'A/demo.gif': gif(),
      'B/demo.mp4': mp4(),
      '.DS_Store': 'x',
      'manifest.json': JSON.stringify({
        license: 'CC BY 4.0',
        files: { 'B/demo.mp4': { source: 'Filmed by me', license: 'All rights reserved' } },
      }),
    });
    const scan = scanLocal(d, ids);
    expect(localMediaIndex.parse(scan.index)).toEqual(scan.index);
    expect(scan.index.entries.map((e) => [e.catalog_id, e.role, e.kind, e.content_type])).toEqual([
      ['A', 'demo', 'gif', 'image/gif'],
      ['A', 'end', 'image', 'image/png'],
      ['A', 'start', 'image', 'image/jpeg'],
      ['B', 'demo', 'video', 'video/mp4'],
    ]);
    const start = scan.index.entries.find((e) => e.role === 'start')!;
    expect(start).toMatchObject({ source: 'local', license: 'CC BY 4.0', attribution: null, width: 30 });
    expect(Buffer.from(scan.files.get(start.sha256)!).includes(Buffer.from('GPS'))).toBe(false);
    expect(start.sha256).toBe(sha256(scan.files.get(start.sha256)!));
    expect(scan.index.entries.at(-1)).toMatchObject({
      license: 'All rights reserved',
      attribution: 'Filmed by me',
    });

    const store = tmp();
    writeLocal(store, scan);
    for (const e of scan.index.entries) expect(isStored(store, e.sha256, e.bytes, true)).toBe(true);
    expect(JSON.parse(readFileSync(join(store, 'local.json'), 'utf8'))).toEqual(scan.index);
  });

  it('defaults the license, and an empty directory clears the index', () => {
    const scan = scanLocal(dir({ 'A/start.webp': webp() }), ids);
    expect(scan.index.entries[0]).toMatchObject({ license: LOCAL_MEDIA_LICENSE, kind: 'image' });
    expect(scanLocal(tmp(), ids).index.entries).toEqual([]);
  });

  it('refuses unknown ids, bad names, wrong types, links and duplicate roles, storing nothing', () => {
    const d = dir({
      'Nope/start.jpg': jpeg(),
      'A/start.jpg': png(),
      'A/side.jpg': jpeg(),
      'A/end.svg': '<svg/>',
      'B/start.jpg': jpeg(),
      'B/start.png': png(),
      'manifest.json': JSON.stringify({ files: { 'B/gone.jpg': {} } }),
    });
    symlinkSync('/etc/passwd', join(d, 'B', 'end.jpg'));
    let err: unknown;
    try {
      scanLocal(d, ids);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(LocalMediaError);
    const problems = (err as LocalMediaError).problems.join('\n');
    expect(problems).toMatch(/Nope: no catalog exercise/);
    expect(problems).toMatch(/A\/start\.jpg: the file is image\/png/);
    expect(problems).toMatch(/A\/side\.jpg: name it/);
    expect(problems).toMatch(/A\/end\.svg: name it/);
    expect(problems).toMatch(/B\/start\.png: B already has a start/);
    expect(problems).toMatch(/B\/end\.jpg: not a regular file/);
    expect(problems).toMatch(/manifest\.json names B\/gone\.jpg/);
    expect(() => scanLocal(dir({ 'manifest.json': '{"licence": "x"}' }), ids)).toThrow(LocalMediaError);
  });

  it('refuses names that are only Object properties (start.constructor) like any other bad name', () => {
    let err: unknown;
    try {
      scanLocal(dir({ 'A/start.constructor': jpeg() }), ids);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(LocalMediaError);
    const problems = (err as LocalMediaError).problems;
    expect(problems).toEqual([expect.stringMatching(/^A\/start\.constructor: name it <role>\.<ext>/)]);
  });

  it('refuses files over the size limit', () => {
    const big = Buffer.concat([jpeg(), Buffer.alloc(10 * 1024 * 1024)]);
    expect(() => scanLocal(dir({ 'A/start.jpg': big }), ids)).toThrow(/larger than/);
  });
});

describe('the media store', () => {
  const m = (
    sha: string,
    role: ExerciseMedia['role'],
    source: ExerciseMedia['source'] = 'free-exercise-db',
  ): ExerciseMedia => ({
    kind: 'image',
    role,
    sha256: sha.repeat(64),
    content_type: 'image/jpeg',
    width: 1,
    height: 1,
    bytes: 1,
    source,
    license: 'Unlicense',
    attribution: null,
    path: `${sha}.jpg`,
  });

  it('merges local media over the seeded ones by role, only files the store has', () => {
    const seeded = [m('a', 'start'), m('b', 'end')];
    const all = new Set(['a', 'b', 'c', 'd'].map((x) => x.repeat(64)));
    expect(mergeMedia(seeded, [], all).map((x) => x.path)).toEqual(['a.jpg', 'b.jpg']);
    expect(
      mergeMedia(seeded, [m('c', 'end', 'local'), m('d', 'demo', 'local')], all).map((x) => x.path),
    ).toEqual(['a.jpg', 'c.jpg', 'd.jpg']);
    // A local file the store lacks doesn't hide the seeded one.
    expect(mergeMedia(seeded, [m('e', 'end', 'local')], all).map((x) => x.path)).toEqual(['a.jpg', 'b.jpg']);
    expect(mergeMedia(seeded, [], new Set())).toEqual([]);
    expect(parseSeededMedia([{ kind: 'nope' }])).toEqual([]);
    expect(parseSeededMedia(seeded)).toEqual(seeded);
  });

  it('sees files and local.json as they change; a missing directory is no media', async () => {
    expect(await new CatalogMediaStore(join(tmp(), 'nothing')).snapshot()).toMatchObject({
      present: new Set(),
    });
    expect(await new CatalogMediaStore(null).open('a'.repeat(64))).toBeNull();
    const dirPath = tmp();
    const warnings: string[] = [];
    const store = new CatalogMediaStore(dirPath, { recheckMs: 0, warn: (w) => warnings.push(w) });
    expect((await store.snapshot()).present.size).toBe(0);
    const scan = scanLocal(
      (() => {
        const d = tmp();
        mkdirSync(join(d, 'A'));
        writeFileSync(join(d, 'A', 'start.png'), png());
        return d;
      })(),
      new Set(['A']),
    );
    writeLocal(dirPath, scan);
    const snap = await store.snapshot();
    expect(snap.local).toHaveLength(1);
    expect(snap.present.has(scan.index.entries[0]!.sha256)).toBe(true);
    const f = await store.open(scan.index.entries[0]!.sha256);
    expect(f?.size).toBe(png().length);
    f?.stream.destroy();
    expect(await store.open('f'.repeat(64))).toBeNull();
    expect(await store.open('../local.json')).toBeNull();

    writeFileSync(join(dirPath, 'local.json'), '{not json');
    utimesSync(join(dirPath, 'local.json'), new Date(), new Date(Date.now() + 5000));
    expect((await store.snapshot()).local).toEqual([]);
    expect(warnings).toEqual(['catalog media: local.json is not JSON; ignoring it']);
  });
});
