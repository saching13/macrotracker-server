import { randomUUID } from 'node:crypto';
import { sync_outbox } from '../../src/db/schema';
import { PhotoUploads, UPLOADS_KEY } from '@macrotracker/mobile-photos/core';
import { photoUploadsHeld } from '../../src/photos/held';
import { SqliteStore } from '../../src/sync/sqlite-store';
import type { LocalWrite } from '../../src/sync/types';
import { DeviceKv } from '../../src/workout/kv';
import { FakePhotoServer, MemoryFiles, jpeg, sha256Sync } from '../../test/photos';
import { ManualClock, settle } from '../../test/timers';
import { workoutPhone } from '../../test/workout';

/*
 * The upload queue and the account the local data belongs to: another
 * account's image never goes up under this session, and another account's
 * sign-in doesn't forget rows whose images are still queued.
 */

const img = jpeg({ seed: 21 });
const sha = sha256Sync(img);
const row: LocalWrite = {
  table: 'fit_progress_photos',
  op: 'upsert',
  row: {
    id: 'a-photo',
    date: '2026-12-01',
    pose: 'front',
    blob_sha256: sha,
    width: 1536,
    height: 2048,
    content_type: 'image/jpeg',
    note: null,
  },
};

async function phone() {
  const clock = new ManualClock();
  const p = await workoutPhone(clock);
  const store = new SqliteStore(p.db, { uuid: randomUUID, now: clock.now, held: photoUploadsHeld });
  const files = new MemoryFiles();
  await files.write(sha, img);
  const server = new FakePhotoServer();
  const uploads = new PhotoUploads({
    kv: new DeviceKv(p.db),
    files,
    now: clock.now,
    timers: clock,
    named: () => true,
    owner: async () => (await store.meta()).accountId,
  });
  const run = async () => {
    uploads.kick();
    await settle();
    await uploads.idle();
  };
  /** As if sync sent the rows: nothing in the outbox. */
  const synced = () => p.db.delete(sync_outbox).run();
  return { p, store, files, server, uploads, run, synced };
}

describe('photo uploads across accounts', () => {
  it('never uploads A’s image under B: not before the claim, nor when it’s refused', async () => {
    const { p, store, server, uploads, run } = await phone();
    await store.write([row], { accountId: 'user-a' });
    await uploads.enqueue(sha, 'image/jpeg');

    // B signs in; sync hasn't claimed the data yet.
    uploads.setTransport(server, 'user-b');
    await run();
    expect(server.calls).toEqual([]);

    // The claim is refused (A's row and image are unsynced).
    expect(await store.claim('user-b')).toBe('mismatch');
    await run();
    expect(server.calls).toEqual([]);

    // No session account known: held too.
    uploads.setTransport(server, null);
    await run();
    expect(server.calls).toEqual([]);

    // A signs back in: it goes.
    uploads.setTransport(server, 'user-a');
    await run();
    expect(server.stored.has(sha)).toBe(true);
    p.live.stop();
  });

  it('counts queued images as unsynced work: B’s claim keeps A’s rows until they’re uploaded', async () => {
    const { p, store, server, uploads, run, synced } = await phone();
    await store.write([row], { accountId: 'user-a' });
    await uploads.enqueue(sha, 'image/jpeg');
    synced();

    expect(await store.claim('user-b')).toBe('mismatch');
    expect(await store.rows('fit_progress_photos')).toHaveLength(1);
    expect(uploads.getSnapshot().queued.has(sha)).toBe(true);

    // A failed upload still counts: the server doesn't have the image.
    server.next.push({ status: 422, code: 'invalid_image' });
    uploads.setTransport(server, 'user-a');
    await run();
    expect(uploads.getSnapshot().failed).toHaveLength(1);
    expect(await store.claim('user-b')).toBe('mismatch');

    // Uploaded: now B's claim forgets A's synced copy.
    await uploads.retryAll();
    await run();
    expect(uploads.getSnapshot().queued.size).toBe(0);
    expect(await store.claim('user-b')).toBe('ok');
    expect(await store.rows('fit_progress_photos')).toEqual([]);
    p.live.stop();
  });

  it('a reset forgets the queue with the rows', async () => {
    const { p, store, server, uploads, run, synced } = await phone();
    await store.write([row], { accountId: 'user-a' });
    await uploads.enqueue(sha, 'image/jpeg');
    synced();
    expect(await p.kv.get(UPLOADS_KEY)).not.toBeNull();

    await store.reset();
    expect(await p.kv.get(UPLOADS_KEY)).toBeNull();
    expect(await store.claim('user-b')).toBe('ok');
    // The queue reads what's saved again: nothing left to upload.
    uploads.setTransport(server, 'user-b');
    await run();
    expect(uploads.getSnapshot().queued.size).toBe(0);
    expect(server.calls).toEqual([]);
    p.live.stop();
  });
});
