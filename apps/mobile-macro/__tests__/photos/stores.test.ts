import { randomUUID } from 'node:crypto';
import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { UPLOADS_KEY, type UploadItem } from '@macrotracker/mobile-photos/core';
import { sql } from 'drizzle-orm';
import { readPref } from '../../src/prefs/prefs';
import { photoDomain } from '../../src/photos/domain';
import { device_kv, sync_state } from '../../src/photos/db/schema';
import {
  clearPhotos,
  heldPhotos,
  openStores,
  photoStanding,
  photosDb,
  photosHeld,
  photoUploads,
} from '../../src/photos/stores';
import { macroDomain } from '../../src/sync/domain';
import { sampleRow } from '../../test/rows';
import { testDb } from '../../test/db';
import * as kit from '../../test/photo-kit';

/*
 * The diary's database and the photos' can't change together, so whose photos
 * these are is settled from what each says, wherever the app was killed.
 * `openStores` is the app starting.
 */

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const S1 = '00000000-0000-4000-8000-0000000000a1';
const S2 = '00000000-0000-4000-8000-0000000000a2';

let mockMacro: SyncDb;
let mockPhotos: () => Promise<SyncDb>;
jest.mock('../../src/db/client', () => ({ openMacroDb: async () => mockMacro }));
jest.mock('../../src/photos/db/client', () => ({ openPhotosDb: () => mockPhotos() }));

let raw: SyncDb;
let warn: jest.SpyInstance;
beforeEach(async () => {
  mockMacro = await testDb();
  raw = await kit.photosDb();
  mockPhotos = async () => raw;
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await openStores();
});
afterEach(() => jest.restoreAllMocks());

const diary = () => new SqliteStore(mockMacro, macroDomain, { uuid: randomUUID, held: photosHeld });
/** The photos as the app writes them. */
const photos = () => new SqliteStore(photosDb(), photoDomain, { uuid: randomUUID });
const add = (seed: number, accountId = A) => {
  const row = kit.photoRow(seed);
  return photos().write([{ table: 'fit_progress_photos', op: 'upsert', row }], { accountId });
};
const queue = (...items: [seed: number, error?: UploadItem['error']][]) => {
  const value = {
    paused: false,
    items: items.map(([seed, error = null]) => ({
      sha256: kit.hashOf(seed),
      content_type: 'image/jpeg',
      attempts: 0,
      next_at: 0,
      error,
    })),
  };
  raw
    .insert(device_kv)
    .values({ key: UPLOADS_KEY, value })
    .onConflictDoUpdate({ target: device_kv.key, set: { value } })
    .run();
};
const owned = async (accountId: string, serverId = S1) => {
  await diary().setMeta({ accountId, serverId });
};
/** A's diary, and two photos: one row not sent with its image waiting, one whose image is refused. */
async function twoPhotos() {
  await owned(A);
  await add(1);
  await add(2);
  raw.run(sql`delete from sync_outbox where seq = 2`);
  queue([1], [2, { code: 'invalid_image', message: 'no' }]);
}
const count = () => diary().unsyncedCount();

describe('what would be lost', () => {
  it('counts each photo once, whether its row, its image or both wait', async () => {
    expect(await count()).toBe(0);
    await twoPhotos();
    expect(heldPhotos(raw)).toEqual({ waiting: 1, failed: 1 });
    expect(await count()).toBe(2);
    queue([1], [2], [3]);
    expect(heldPhotos(raw)).toEqual({ waiting: 3, failed: 0 });
  });

  it('counts a deletion that hasn’t been sent', async () => {
    await owned(A);
    await add(1);
    raw.run(sql`delete from sync_outbox`);
    const [row] = kit.photoRows(raw);
    await photos().write([{ table: 'fit_progress_photos', op: 'delete', id: row!.id }]);
    expect(await count()).toBe(1);
  });

  it('another account can’t take a diary that has synced while photos wait', async () => {
    await twoPhotos();
    expect(await diary().claim(B)).toBe('mismatch');
    expect(kit.photoRows(raw)).toHaveLength(2);
    expect(photoStanding(B)).toBe('other-account');
    expect(photoStanding(A)).toBe('ready');
  });
});

describe('images the server may not have', () => {
  const items = () =>
    (raw.select().from(device_kv).all()[0]?.value as { items: UploadItem[] } | undefined)?.items ?? [];
  const uploading = () => new SqliteStore(photosDb(), photoDomain, { uuid: randomUUID, held: photoUploads });
  beforeEach(async () => {
    kit.photoFiles.map.clear();
    await owned(A);
    await add(1);
    await add(2);
    await kit.photoFiles.write(kit.hashOf(1), kit.image(1));
    raw.run(sql`delete from sync_outbox`);
    await photos().setMeta({ accountId: A, serverId: S1, cursor: 9 });
  });

  it('a server restored from a backup gets this phone’s again, and until then they aren’t lost', async () => {
    expect(await count()).toBe(0);
    await uploading().requeueNewer(3);
    // Not the one whose image another phone has.
    expect(items().map((i) => i.sha256)).toEqual([kit.hashOf(1)]);
    expect(await count()).toBe(1);
    expect(await diary().claim(B)).toBe('mismatch');
  });

  it('so does one made anew; what waits already waits once', async () => {
    queue([1, { code: 'invalid_image', message: 'no' }]);
    await uploading().setMeta({ serverId: S2 });
    expect(items()).toHaveLength(1);
  });

  it('one added as the app was killed, before its upload was queued, is queued at the next start', async () => {
    const row = kit.photoRow(3);
    await kit.photoFiles.write(kit.hashOf(3), kit.image(3));
    await photos().write([{ table: 'fit_progress_photos', op: 'upsert', row }]);
    await openStores();
    expect(items().map((i) => i.sha256)).toEqual([kit.hashOf(3)]);
  });
});

describe('killed while another account takes over', () => {
  const replace = () => diary().replaceAccount({ accountId: B, serverId: S2 });
  const expectCleared = () => {
    expect(kit.photoRows(raw)).toEqual([]);
    expect(raw.select().from(sync_state).all()).toEqual([]);
    expect(heldPhotos(raw)).toEqual({ waiting: 0, failed: 0 });
    expect(readPref(mockMacro, 'photos_clearing')).toBeNull();
  };

  it('before the diary changed: the photos stay', async () => {
    await twoPhotos();
    await openStores();
    expect(kit.photoRows(raw)).toHaveLength(2);
    expect(photoStanding(A)).toBe('ready');
  });

  it('while the diary was changing: neither changed', async () => {
    await twoPhotos();
    const failing = new SqliteStore(mockMacro, macroDomain, {
      uuid: randomUUID,
      held: {
        count: photosHeld.count,
        clear: (tx) => {
          photosHeld.clear(tx);
          throw new Error('killed');
        },
      },
    });
    await expect(failing.replaceAccount({ accountId: B, serverId: S2 })).rejects.toThrow('killed');
    await openStores();
    expect(kit.photoRows(raw)).toHaveLength(2);
    expect(photoStanding(A)).toBe('ready');
    await add(3);
  });

  it('after the diary changed, before the photos: nobody gets them, and the next start clears them', async () => {
    await twoPhotos();
    await replace();
    expect(kit.photoRows(raw)).toHaveLength(2);
    expect([photoStanding(A), photoStanding(B)]).toEqual(['other-account', 'clear']);
    // Nor are they anyone's to lose any more.
    expect(await count()).toBe(0);
    await openStores();
    expectCleared();
    expect(photoStanding(B)).toBe('ready');
  });

  it('after the photos were cleared, before that was noted: clears nothing twice', async () => {
    await twoPhotos();
    await replace();
    await new SqliteStore(raw, photoDomain, { uuid: randomUUID }).reset();
    await openStores();
    expectCleared();
    await add(3, B);
    await openStores();
    expect(kit.photoRows(raw)).toHaveLength(1);
  });

  it('during a reset, which leaves the diary nobody’s', async () => {
    await twoPhotos();
    await diary().reset();
    expect(photoStanding(B)).toBe('loading');
    // The same account can be the next one.
    await owned(A);
    expect(photoStanding(A)).toBe('clear');
    await openStores();
    expectCleared();
  });

  it('after a synced diary was taken over', async () => {
    await owned(A);
    await add(1);
    raw.run(sql`delete from sync_outbox`);
    expect(await diary().claim(B)).toBe('ok');
    expect(photoStanding(B)).toBe('clear');
    await openStores();
    expectCleared();
  });
});

describe('without a yes', () => {
  it('photos of another account that aren’t on its server are kept, and not shown', async () => {
    await twoPhotos();
    await owned(B); // not by the app: a backup of one file, say
    await openStores();
    expect(photoStanding(B)).toBe('other-account');
    expect(kit.photoRows(raw)).toHaveLength(2);
  });

  it('those that are on it go', async () => {
    await owned(A);
    await add(1);
    raw.run(sql`delete from sync_outbox`);
    await owned(B);
    expect(photoStanding(B)).toBe('clear');
    await clearPhotos();
    expect(photoStanding(B)).toBe('ready');
    expect(kit.photoRows(raw)).toEqual([]);
  });

  it('the same account on a server made anew keeps its photos: the phone may have the only ones', async () => {
    await owned(A);
    await add(1);
    await photos().setMeta({ serverId: S1 });
    raw.run(sql`delete from sync_outbox`);
    await owned(A, S2);
    await openStores();
    expect(photoStanding(A)).toBe('ready');
    expect(kit.photoRows(raw)).toHaveLength(1);
  });
});

describe('photos that can’t be read', () => {
  it('whose they are: they’re never cleared, and the diary still opens', async () => {
    await twoPhotos();
    await diary().replaceAccount({ accountId: B, serverId: S2 });
    raw.run(sql`alter table sync_state rename to gone`);
    expect(await openStores()).toBe(mockMacro);
    expect(photoStanding(B)).toBe('error');
    expect(kit.photoRows(raw)).toHaveLength(2);
    expect(readPref(mockMacro, 'photos_clearing')).toBe(true);
    expect(warn).toHaveBeenCalled();
    raw.run(sql`alter table gone rename to sync_state`);
    await openStores();
    expect(kit.photoRows(raw)).toEqual([]);
  });

  it('the database: the diary works, and no other account can take its place', async () => {
    await owned(A);
    mockPhotos = () => Promise.reject(new Error('disk I/O error'));
    expect(await openStores()).toBe(mockMacro);
    expect(photoStanding(A)).toBe('error');
    expect(await diary().claim(A)).toBe('ok');
    const why =
      'The photos on this phone couldn’t be opened, so the app can’t tell whether they’re on your server.';
    await expect(diary().claim(B)).rejects.toThrow(why);
    await diary().write([{ table: 'foods', op: 'upsert', row: sampleRow('foods') }]);
    await expect(count()).rejects.toThrow(why);
  });
});
