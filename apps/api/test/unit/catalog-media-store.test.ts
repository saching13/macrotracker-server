import { mkdirSync, mkdtempSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogMediaStore } from '../../src/services/catalog-media.js';

// The store's fs calls, so a test can make one fail the way a real volume does
// (tests run as root, which no file mode keeps out).
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof fsp>();
  return { ...real, readdir: vi.fn(real.readdir), readFile: vi.fn(real.readFile), open: vi.fn(real.open) };
});

const fail = (code: string) => Object.assign(new Error(`${code}: nope`), { code });
const tmp = () => mkdtempSync(join(tmpdir(), 'mt-media-store-'));
const sha = (c: string) => c.repeat(64);

function storeDir(names: string[]): string {
  const d = tmp();
  mkdirSync(join(d, 'sha256'));
  for (const n of names) writeFileSync(join(d, 'sha256', n), 'x');
  return d;
}

afterEach(() => vi.clearAllMocks());

describe('the media store, when the volume misbehaves', () => {
  it('keeps the last snapshot when the directory or local.json can’t be read, and warns once', async () => {
    const d = storeDir([sha('a')]);
    const warnings: string[] = [];
    const store = new CatalogMediaStore(d, { recheckMs: 0, warn: (w) => warnings.push(w) });
    const first = await store.snapshot();
    expect([...first.present]).toEqual([sha('a')]);

    vi.mocked(fsp.readdir).mockRejectedValueOnce(fail('EACCES'));
    expect(await store.snapshot()).toBe(first);
    vi.mocked(fsp.readFile).mockRejectedValueOnce(fail('EACCES'));
    expect(await store.snapshot()).toBe(first);
    vi.mocked(fsp.readFile).mockRejectedValueOnce(fail('EISDIR'));
    expect(await store.snapshot()).toBe(first);
    expect(warnings).toEqual([
      expect.stringMatching(/can't read .* \(EACCES\); keeping what was there/),
      expect.stringMatching(/\(EISDIR\)/),
    ]);

    // Readable again: back to normal, and a new failure warns again.
    writeFileSync(join(d, 'sha256', sha('b')), 'x');
    expect((await store.snapshot()).present.size).toBe(2);
    vi.mocked(fsp.readdir).mockRejectedValueOnce(fail('EACCES'));
    expect((await store.snapshot()).present.size).toBe(2);
    expect(warnings).toHaveLength(3);
  });

  it('starts empty when the store was never readable, and checks again later', async () => {
    const d = storeDir([sha('a')]);
    const store = new CatalogMediaStore(d, { recheckMs: 0, warn: () => undefined });
    vi.mocked(fsp.readdir).mockRejectedValueOnce(fail('EACCES'));
    expect((await store.snapshot()).present.size).toBe(0);
    expect((await store.snapshot()).present.size).toBe(1);
  });

  it('treats a store path that isn’t a directory (ENOTDIR) as no media', async () => {
    const d = tmp();
    writeFileSync(join(d, 'sha256'), 'not a directory');
    const warnings: string[] = [];
    const store = new CatalogMediaStore(d, { recheckMs: 0, warn: (w) => warnings.push(w) });
    expect((await store.snapshot()).present.size).toBe(0);
    expect(await store.open(sha('a'))).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('serves an unreadable file as missing, with a warning', async () => {
    const d = storeDir([sha('a')]);
    const warnings: string[] = [];
    const store = new CatalogMediaStore(d, { warn: (w) => warnings.push(w) });
    vi.mocked(fsp.open).mockRejectedValueOnce(fail('EACCES'));
    expect(await store.open(sha('a'))).toBeNull();
    expect(warnings).toEqual([`catalog media: can't open ${sha('a')} (EACCES)`]);
  });

  it('sees a file added without the directory’s mtime changing', async () => {
    const d = storeDir([sha('a')]);
    const store = new CatalogMediaStore(d, { recheckMs: 0 });
    const first = await store.snapshot();
    // Same snapshot (and key) while nothing changes, so the catalog isn't rebuilt.
    expect(await store.snapshot()).toBe(first);
    const { atime, mtime } = statSync(join(d, 'sha256'));
    writeFileSync(join(d, 'sha256', sha('b')), 'x');
    utimesSync(join(d, 'sha256'), atime, mtime);
    const next = await store.snapshot();
    expect(next.present.has(sha('b'))).toBe(true);
    expect(next.key).not.toBe(first.key);
  });

  it('waits recheckMs before looking again', async () => {
    const d = storeDir([]);
    const store = new CatalogMediaStore(d, { recheckMs: 60_000 });
    await store.snapshot();
    writeFileSync(join(d, 'sha256', sha('a')), 'x');
    expect((await store.snapshot()).present.size).toBe(0);
    expect(fsp.readdir).toHaveBeenCalledTimes(1);
  });
});
