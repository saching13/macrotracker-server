import { photoPruner } from '@macrotracker/mobile-photos/core';
import { PhotoUploads } from '@macrotracker/mobile-photos/core';
import { MemoryFiles, MemoryKv, jpeg, sha256Sync } from '../../test/photos';
import { settle } from '../../test/timers';

/* Pruning images no row names, while photos are being added. */

const old = jpeg({ seed: 31 });
const fresh = jpeg({ seed: 32 });
const gone = jpeg({ seed: 33 });
const shaOld = sha256Sync(old);
const shaFresh = sha256Sync(fresh);
const shaGone = sha256Sync(gone);

/** device_kv whose reads wait while `gate` is closed. */
class GatedKv extends MemoryKv {
  private waiting: (() => void)[] = [];
  closed = false;
  override async get<T>(key: string): Promise<T | null> {
    while (this.closed) await new Promise<void>((r) => this.waiting.push(r));
    return super.get<T>(key);
  }
  open() {
    this.closed = false;
    for (const r of this.waiting.splice(0)) r();
  }
}

async function setup() {
  const kv = new GatedKv();
  const files = new MemoryFiles();
  await files.write(shaOld, old);
  await files.write(shaGone, gone);
  const uploads = new PhotoUploads({ kv, files });
  await uploads.enqueue(shaGone, 'image/jpeg');
  let rows: { blob_sha256: string }[] | null = [{ blob_sha256: shaOld }];
  const adding = new Set<string>();
  const pruner = photoPruner({ uploads, files, rows: () => rows, adding });
  return {
    kv,
    files,
    uploads,
    adding,
    pruner,
    setRows: (r: typeof rows) => {
      rows = r;
    },
    rows: () => rows,
  };
}

describe('photoPruner', () => {
  it('forgets the queued upload and file of a deleted photo, and nothing else', async () => {
    const { files, uploads, pruner } = await setup();
    await pruner.run();
    expect(uploads.getSnapshot().queued.size).toBe(0);
    expect(files.list()).toEqual([shaOld]);
  });

  it('waits for the rows', async () => {
    const { files, uploads, pruner, setRows } = await setup();
    setRows(null);
    await pruner.run();
    expect(uploads.getSnapshot().queued.has(shaGone)).toBe(true);
    expect(files.list()).toHaveLength(2);
  });

  it('keeps a photo added while it runs: stored, then its row, then queued', async () => {
    const { kv, files, uploads, adding, pruner, setRows, rows } = await setup();
    kv.closed = true;
    const pruning = pruner.run();
    await settle();

    // The add: held, stored, its row written; the queue is busy with the prune.
    adding.add(shaFresh);
    await files.write(shaFresh, fresh);
    const queued = uploads.enqueue(shaFresh, 'image/jpeg');
    kv.open();
    await pruning;
    expect(files.has(shaFresh)).toBe(true);

    setRows([...rows()!, { blob_sha256: shaFresh }]);
    await queued;
    adding.delete(shaFresh);
    await pruner.run();
    expect(files.has(shaFresh)).toBe(true);
    expect([...uploads.getSnapshot().queued]).toEqual([shaFresh]);
    expect(files.has(shaGone)).toBe(false);
  });

  it('judges a file against the rows as they are when it removes it', async () => {
    const { kv, files, uploads, pruner, setRows } = await setup();
    kv.closed = true;
    const pruning = pruner.run();
    await settle();
    // The rows changed (a photo arrived naming the "gone" image) while the queue was busy.
    setRows([{ blob_sha256: shaOld }, { blob_sha256: shaGone }]);
    kv.open();
    await pruning;
    expect(files.has(shaGone)).toBe(true);
    expect(uploads.getSnapshot().queued.has(shaGone)).toBe(true);
  });

  it('runs once more when asked during a run', async () => {
    const { kv, files, pruner, setRows } = await setup();
    kv.closed = true;
    const first = pruner.run();
    await settle();
    const second = pruner.run();
    setRows([]);
    kv.open();
    await Promise.all([first, second]);
    expect(files.list()).toEqual([]);
  });
});
