import { UPLOADS_KEY, PhotoUploads } from '@macrotracker/mobile-photos/core';
import { FakePhotoServer, MemoryFiles, MemoryKv, jpeg, sha256Sync } from '../../test/photos';
import { ManualClock, settle } from '../../test/timers';

/* The upload queue: retries with backoff, permanent failures, the 404 pause, persistence. */

const img1 = jpeg({ seed: 1 });
const img2 = jpeg({ seed: 2 });
const sha1 = sha256Sync(img1);
const sha2 = sha256Sync(img2);

async function setup({ transport = true }: { transport?: boolean } = {}) {
  const clock = new ManualClock();
  const kv = new MemoryKv();
  const files = new MemoryFiles();
  await files.write(sha1, img1);
  await files.write(sha2, img2);
  const server = new FakePhotoServer();
  const errors: string[] = [];
  const make = () =>
    new PhotoUploads({
      kv,
      files,
      now: clock.now,
      timers: clock,
      random: () => 0.5,
      onError: (m) => errors.push(m),
    });
  const uploads = make();
  if (transport) uploads.setTransport(server);
  const run = async () => {
    await settle();
    await uploads.idle();
  };
  return { clock, kv, files, server, uploads, make, run, errors };
}

describe('PhotoUploads', () => {
  it('uploads what’s queued and forgets it on 201 or 200', async () => {
    const { uploads, server, run } = await setup();
    await uploads.enqueue(sha1, 'image/jpeg');
    await uploads.enqueue(sha2, 'image/jpeg');
    await run();
    expect([...server.stored.keys()].sort()).toEqual([sha1, sha2].sort());
    expect(uploads.getSnapshot()).toMatchObject({ pending: 0, failed: [], paused: false });
    // The second time the server already has it (200 created: false); the item still goes.
    await uploads.enqueue(sha1, 'image/jpeg');
    await run();
    expect(uploads.getSnapshot().pending).toBe(0);
  });

  it('waits for a transport (signed in) and for the photos module', async () => {
    const { uploads, server, run } = await setup({ transport: false });
    await uploads.enqueue(sha1, 'image/jpeg');
    await run();
    expect(server.calls).toEqual([]);
    expect(uploads.getSnapshot().pending).toBe(1);

    uploads.setEnabled(false);
    uploads.setTransport(server);
    await run();
    expect(server.calls).toEqual([]);

    uploads.setEnabled(true);
    await run();
    expect(server.stored.has(sha1)).toBe(true);
  });

  it('retries offline, 429 and 5xx with backoff, holding the rest too', async () => {
    const { uploads, server, clock, run } = await setup();
    server.next.push('offline', { status: 429, code: 'rate_limited' }, { status: 503, code: 'unavailable' });
    await uploads.enqueue(sha1, 'image/jpeg');
    await uploads.enqueue(sha2, 'image/jpeg');
    await run();
    expect(server.calls).toEqual([`PUT ${sha1.slice(0, 8)}`]);
    // Equal jitter with random 0.5: 3/4 of 5 s, then of 10 s, then of 20 s.
    expect(clock.delays()).toEqual([3_750]);
    clock.advance(3_750);
    await run();
    expect(clock.delays()).toEqual([7_500]);
    clock.advance(7_500);
    await run();
    expect(clock.delays()).toEqual([15_000]);
    clock.advance(15_000);
    await run();
    expect(server.calls).toHaveLength(5);
    expect(server.stored.size).toBe(2);
    expect(uploads.getSnapshot().pending).toBe(0);
    expect(clock.delays()).toEqual([]);
  });

  it('keeps metadata and hash failures for the user, without retrying them', async () => {
    const { uploads, server, clock, run } = await setup();
    server.next.push({ status: 422, code: 'photo_metadata' }, { status: 422, code: 'hash_mismatch' });
    await uploads.enqueue(sha1, 'image/jpeg');
    await uploads.enqueue(sha2, 'image/jpeg');
    await run();
    const s = uploads.getSnapshot();
    expect(s.pending).toBe(0);
    expect(s.failed.map((f) => [f.sha256, f.error?.code])).toEqual([
      [sha1, 'photo_metadata'],
      [sha2, 'hash_mismatch'],
    ]);
    expect(s.failed[0]!.error?.message).toMatch(/metadata/);
    clock.advance(24 * 3_600_000);
    await run();
    expect(server.calls).toHaveLength(2);

    // "Try again" retries them; "Dismiss" forgets one.
    await uploads.retryAll();
    await run();
    expect(server.stored.size).toBe(2);
    expect(uploads.getSnapshot().failed).toEqual([]);
  });

  it('marks a too-large image and a missing file as failed', async () => {
    const { uploads, server, files, run } = await setup();
    server.next.push({ status: 413, code: 'payload_too_large' });
    await uploads.enqueue(sha1, 'image/jpeg');
    files.remove(sha2);
    await uploads.enqueue(sha2, 'image/jpeg');
    await run();
    expect(uploads.getSnapshot().failed.map((f) => f.error?.code)).toEqual(['payload_too_large', 'missing']);
    await uploads.remove(sha1);
    expect(uploads.getSnapshot().failed.map((f) => f.sha256)).toEqual([sha2]);
  });

  it('pauses on 404 (photos off on the server) until resumed', async () => {
    const { uploads, server, clock, run } = await setup();
    server.disabled = true;
    await uploads.enqueue(sha1, 'image/jpeg');
    await uploads.enqueue(sha2, 'image/jpeg');
    await run();
    expect(server.calls).toHaveLength(1);
    expect(uploads.getSnapshot()).toMatchObject({ paused: true, pending: 2 });
    expect(clock.delays()).toEqual([]);
    // Nothing more while paused, even for a new photo.
    await uploads.enqueue(sha1, 'image/jpeg');
    await run();
    expect(server.calls).toHaveLength(1);

    server.disabled = false;
    await uploads.resume();
    await run();
    expect(server.stored.size).toBe(2);
    expect(uploads.getSnapshot()).toMatchObject({ paused: false, pending: 0 });
  });

  it('survives the app being killed', async () => {
    const { uploads, server, kv, make, run } = await setup({ transport: false });
    await uploads.enqueue(sha1, 'image/jpeg');
    uploads.stop();
    expect(JSON.parse(kv.map.get(UPLOADS_KEY)!)).toMatchObject({ items: [{ sha256: sha1 }], paused: false });

    const again = make();
    await again.load();
    expect(again.getSnapshot()).toMatchObject({ pending: 1 });
    again.setTransport(server);
    await settle();
    await again.idle();
    expect(server.stored.has(sha1)).toBe(true);
    await run();
  });

  it('never uploads an image no photo row names, and waits until the rows are read', async () => {
    const clock = new ManualClock();
    const files = new MemoryFiles();
    await files.write(sha1, img1);
    await files.write(sha2, img2);
    const server = new FakePhotoServer();
    let rows: string[] | null = null;
    const uploads = new PhotoUploads({
      kv: new MemoryKv(),
      files,
      now: clock.now,
      timers: clock,
      named: (s) => (rows ? rows.includes(s) : null),
    });
    uploads.setTransport(server);
    await uploads.enqueue(sha1, 'image/jpeg');
    await uploads.enqueue(sha2, 'image/jpeg');
    await settle();
    await uploads.idle();
    expect(server.calls).toEqual([]);

    rows = [sha2];
    uploads.kick();
    await settle();
    await uploads.idle();
    expect([...server.stored.keys()]).toEqual([sha2]);
    expect(uploads.getSnapshot().queued.size).toBe(0);
  });

  it('forgets an image whose photo was deleted', async () => {
    const { uploads, server, run } = await setup({ transport: false });
    await uploads.enqueue(sha1, 'image/jpeg');
    await uploads.remove(sha1);
    uploads.setTransport(server);
    await run();
    expect(server.calls).toEqual([]);
    expect(uploads.getSnapshot().queued.size).toBe(0);
  });

  it('reads the saved queue again after a failed read', async () => {
    const { kv, make } = await setup({ transport: false });
    await kv.set(UPLOADS_KEY, {
      items: [{ sha256: sha1, content_type: 'image/jpeg', attempts: 0, next_at: 0, error: null }],
      paused: false,
    });
    const get = jest.spyOn(kv, 'get').mockRejectedValueOnce(new Error('database is locked'));
    const uploads = make();
    await expect(uploads.load()).rejects.toThrow('database is locked');
    await uploads.load();
    expect(uploads.getSnapshot().pending).toBe(1);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('prunes against the queue as it stands when the change runs', async () => {
    const { uploads } = await setup({ transport: false });
    await uploads.enqueue(sha1, 'image/jpeg');
    const keep = new Set<string>();
    // Queued (and named) while the prune waits its turn.
    const queued = uploads.enqueue(sha2, 'image/jpeg');
    keep.add(sha2);
    await Promise.all([queued, uploads.prune((s) => keep.has(s))]);
    expect([...uploads.getSnapshot().queued]).toEqual([sha2]);
  });

  it('follows the saved queue when it’s cleared underneath (a reset)', async () => {
    const { uploads, kv, server, run } = await setup({ transport: false });
    await uploads.enqueue(sha1, 'image/jpeg');
    await uploads.idle();
    await kv.delete(UPLOADS_KEY);
    uploads.setTransport(server);
    await run();
    expect(server.calls).toEqual([]);
    expect(uploads.getSnapshot().pending).toBe(0);
  });
});
