import { stripPhotoMetadata } from '@macrotracker/shared';
import { addPhoto, type PipelineDeps } from '@macrotracker/mobile-photos/core';
import type { LocalWrite } from '../../src/sync/types';
import { MemoryFiles, jpeg, sha256, sha256Sync } from '../../test/photos';

/* Adding a photo: resize → strip → hash → store → row → queue, and nothing left behind when a step fails. */

const picked = { uri: 'file:///picker/IMG_0001.HEIC', width: 3024, height: 4032 };
const input = { date: '2026-12-01', pose: 'front' as const, note: '' };

function setup(encoded: Uint8Array) {
  const log: string[] = [];
  const files = new MemoryFiles();
  const writes: LocalWrite[][] = [];
  const queued: [string, string][] = [];
  const deps: PipelineDeps = {
    resize: async (uri) => {
      log.push(`resize ${uri}`);
      return encoded;
    },
    sha256: async (b) => {
      log.push('hash');
      return sha256(b);
    },
    files: {
      ...files,
      has: files.has,
      read: files.read,
      list: files.list,
      uri: files.uri,
      remove: (sha) => {
        log.push('remove file');
        files.remove(sha);
      },
      write: async (sha, b) => {
        log.push('store');
        await files.write(sha, b);
      },
    },
    write: async (w) => {
      log.push('row');
      writes.push(w);
    },
    enqueue: async (sha, type) => {
      log.push('queue');
      queued.push([sha, type]);
    },
    uuid: () => 'photo-1',
  };
  return { deps, log, files, writes, queued };
}

describe('addPhoto', () => {
  it('runs resize → strip → hash → store → row → queue, with the metadata gone', async () => {
    const encoded = jpeg({ exif: true, width: 1536, height: 2048 });
    const { deps, log, files, writes, queued } = setup(encoded);
    const row = await addPhoto(deps, picked, { ...input, note: 'week 12' });

    expect(log).toEqual([`resize ${picked.uri}`, 'hash', 'store', 'row', 'queue']);
    const clean = jpeg({ width: 1536, height: 2048 });
    const sha = sha256Sync(clean);
    // The stored bytes are the stripped ones, named by their hash, and carry no metadata.
    expect(files.map.get(sha)).toEqual(clean);
    expect(stripPhotoMetadata(files.map.get(sha)!).removed).toEqual([]);
    expect(new TextDecoder('latin1').decode(files.map.get(sha)!)).not.toContain('GPS');
    expect(row).toEqual({
      id: 'photo-1',
      date: '2026-12-01',
      pose: 'front',
      blob_sha256: sha,
      width: 1536,
      height: 2048,
      content_type: 'image/jpeg',
      note: 'week 12',
    });
    expect(writes).toEqual([[{ table: 'fit_progress_photos', op: 'upsert', row }]]);
    expect(queued).toEqual([[sha, 'image/jpeg']]);
  });

  it('takes the size from the encoded image, not the picker', async () => {
    const { deps } = setup(jpeg({ width: 2048, height: 1536 }));
    const row = await addPhoto(deps, picked, input);
    expect([row.width, row.height]).toEqual([2048, 1536]);
  });

  it('stores the same image once', async () => {
    const encoded = jpeg();
    const { deps, files } = setup(encoded);
    await addPhoto(deps, picked, input);
    await addPhoto({ ...deps, uuid: () => 'photo-2' }, picked, input);
    expect(files.writes).toHaveLength(1);
  });

  it('checks the form before touching the image', async () => {
    const { deps, log } = setup(jpeg());
    await expect(addPhoto(deps, picked, { ...input, date: 'yesterday' })).rejects.toThrow('YYYY-MM-DD');
    expect(log).toEqual([]);
  });

  it('refuses an image it can’t read, storing nothing', async () => {
    const { deps, log, files } = setup(new TextEncoder().encode('GIF89a not a jpeg'));
    await expect(addPhoto(deps, picked, input)).rejects.toThrow('Couldn’t read that image');
    expect(log).toEqual([`resize ${picked.uri}`]);
    expect(files.map.size).toBe(0);
  });

  it('removes the new file when the row can’t be written, and queues nothing', async () => {
    const { deps, log, files } = setup(jpeg());
    deps.write = async () => {
      log.push('row');
      throw new Error('disk full');
    };
    deps.exists = async () => false;
    await expect(addPhoto(deps, picked, input)).rejects.toThrow('disk full');
    expect(log).toEqual([`resize ${picked.uri}`, 'hash', 'store', 'row', 'remove file']);
    expect(files.map.size).toBe(0);
  });

  it('keeps the file and queues it when the row was written but reading it back failed', async () => {
    const { deps, log, files, queued } = setup(jpeg());
    const stored: string[] = [];
    const errors: string[] = [];
    deps.write = async (w) => {
      log.push('row');
      const first = w[0];
      if (first?.op === 'upsert') stored.push(String(first.row.id));
      throw new Error('reload failed');
    };
    deps.exists = async (id) => stored.includes(id);
    deps.onError = (m) => errors.push(m);
    const row = await addPhoto(deps, picked, input);
    expect(row.id).toBe('photo-1');
    expect(log).toEqual([`resize ${picked.uri}`, 'hash', 'store', 'row', 'queue']);
    expect(files.map.has(row.blob_sha256)).toBe(true);
    expect(queued).toEqual([[row.blob_sha256, 'image/jpeg']]);
    expect(errors).toEqual(['the photo was saved, but reading it back failed']);
  });

  it('keeps the file when it can’t tell whether the row was written', async () => {
    const { deps, files } = setup(jpeg());
    deps.write = async () => {
      throw new Error('disk full');
    };
    deps.exists = async () => {
      throw new Error('database closed');
    };
    await expect(addPhoto(deps, picked, input)).rejects.toThrow('disk full');
    expect(files.map.size).toBe(1);
  });

  it('counts the photo as saved when only queueing its upload fails, so saving again makes no second row', async () => {
    const { deps, writes, files } = setup(jpeg());
    const errors: string[] = [];
    deps.enqueue = async () => {
      throw new Error('database is locked');
    };
    deps.onError = (m) => errors.push(m);
    const row = await addPhoto(deps, picked, input);
    expect(writes).toHaveLength(1);
    expect(files.map.has(row.blob_sha256)).toBe(true);
    expect(errors).toEqual(['the photo was saved, but its upload couldn’t be queued']);
  });

  it('holds the image against pruning from hashing until it’s queued', async () => {
    const { deps, log } = setup(jpeg());
    deps.hold = (sha) => {
      log.push(`hold ${sha.slice(0, 4)}`);
      return () => log.push('release');
    };
    const row = await addPhoto(deps, picked, input);
    expect(log.slice(2)).toEqual([`hold ${row.blob_sha256.slice(0, 4)}`, 'store', 'row', 'queue', 'release']);
  });
});
