import { SqliteStore } from '@macrotracker/mobile-core/sync';
import { type Photos, usePhotos } from '@macrotracker/mobile-photos';
import { act, render, waitFor } from '@testing-library/react-native';
import { MacroDataProvider } from '../../src/data/provider';
import {
  PhotosProvider,
  usePhotoRows,
  usePhotoState,
  usePhotoSync,
  useSyncNow,
  useUnsyncedPhotos,
} from '../../src/photos/provider';
import { openStores, photosHeld } from '../../src/photos/stores';
import { SessionProvider, type SessionState, useSession } from '../../src/session';
import { macroDomain } from '../../src/sync/domain';
import { SyncProvider, useServerChange, useSyncStatus } from '../../src/sync/provider';
import { ACCOUNT, secureStore, startSignedIn } from '../../test/app';
import { AWAY, HOME, ME, OTHER, PASSWORD, YOU, addAccount, startNetwork } from '../../test/network';
import {
  hashOf,
  image,
  openPhotosDb,
  photoFiles,
  photoRow,
  photoRows,
  picked,
  camera,
} from '../../test/photo-kit';

/*
 * The photos' provider with the diary's, both syncing, as the app mounts
 * them: which account's photos are shown, saved and sent, and when the
 * server doesn't store photos.
 */

jest.mock(
  'expo-secure-store',
  () => jest.requireActual<{ secureStore: object }>('../../test/app').secureStore,
);
jest.mock('../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<{ openDb: () => unknown }>('../../test/app').openDb(),
}));
jest.mock('../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<{ bundledFoods: object }>('../../test/app').bundledFoods,
}));

let n: Awaited<ReturnType<typeof startNetwork>>;
let raw: Awaited<ReturnType<typeof openPhotosDb>>;
let warn: jest.SpyInstance;

let session: SessionState;
let change: ReturnType<typeof useServerChange>;
let diary: ReturnType<typeof useSyncStatus>;
let photos: Photos | null;
let rows: ReturnType<typeof usePhotoRows>;
let sync: ReturnType<typeof usePhotoSync>;
let state: ReturnType<typeof usePhotoState>;
let unsynced: number | null;
let syncNow: () => void;
function Probe() {
  session = useSession();
  change = useServerChange();
  diary = useSyncStatus();
  photos = usePhotos();
  rows = usePhotoRows();
  sync = usePhotoSync();
  state = usePhotoState();
  unsynced = useUnsyncedPhotos();
  syncNow = useSyncNow();
  return null;
}
const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const start = async () => {
  const app = await render(
    <SessionProvider>
      <SyncProvider>
        <MacroDataProvider>
          <PhotosProvider>
            <Probe />
          </PhotosProvider>
        </MacroDataProvider>
      </SyncProvider>
    </SessionProvider>,
  );
  await settle();
  return app;
};
const add = (seed: number, date = '2026-12-02') =>
  act(async () => void (await photos!.add(picked(seed), { date, pose: 'front', note: 'n' })));
const now = async () => {
  await act(async () => syncNow());
  await settle();
};
const idle = () => waitFor(() => expect(diary.phase).toBe('idle'));
const at = (origin: string) => n.photos.seen.filter((r) => r.origin === origin);
const onServer = (email: string) =>
  Object.values(n.photos.of(email).rows.snapshot()).map((r) => r.blob_sha256 as string);

beforeEach(async () => {
  n = await startNetwork();
  raw = await openPhotosDb();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  // Neither hashes, notes nor image addresses, whatever went wrong.
  for (const call of warn.mock.calls) expect(call.join(' ')).not.toMatch(/[0-9a-f]{64}|file:/);
  jest.restoreAllMocks();
});

describe('one account', () => {
  it('sends a photo and its image, and gets those of other devices', async () => {
    n.photos.seed(ME, photoRow(1));
    // The live server sends everything of the domain; the rest is dropped.
    n.photos.of(ME).rows.bootstrap({
      schema_version: 2,
      rows: [
        { table: 'fit_body_measurements', row: { id: 'm', date: '2026-12-01', weight_kg: 80 } as never },
      ],
    });
    await start();
    expect(state).toBe('ready');
    expect(rows!.map((r) => r.blob_sha256)).toEqual([hashOf(1)]);
    await add(2);
    expect(rows!.map((r) => r.blob_sha256)).toEqual([hashOf(2), hashOf(1)]);
    await now();
    expect(onServer(ME).sort()).toEqual([hashOf(1), hashOf(2)].sort());
    expect(n.photos.of(ME).images.get(hashOf(2))).toEqual(image(2));
    expect(sync).toEqual({ served: true, waiting: 0, failed: 0 });
    await act(async () => photos!.remove(rows![0]!.id));
    await now();
    expect(onServer(ME)).toEqual([hashOf(1)]);
    expect(photoFiles.list()).toEqual([]);
  });

  it('counts a photo once while it waits, and keeps it through a sign-out', async () => {
    await start();
    n.net.at.delete(HOME);
    await add(1);
    await now();
    expect(sync).toEqual({ served: true, waiting: 1, failed: 0 });
    expect(unsynced).toBe(1);
    await act(async () => session.signOut());
    await settle();
    expect(rows).toBeNull();
    expect(photoRows(raw)).toHaveLength(1);
    n.net.at.set(HOME, n.home);
    await act(async () => session.signIn(HOME, ME, PASSWORD));
    await settle();
    expect(rows).toHaveLength(1);
    expect(onServer(ME)).toEqual([hashOf(1)]);
  });

  it('counts an image the server refuses as failed', async () => {
    await start();
    n.photos.refuse = 'invalid_image';
    await add(1);
    await now();
    expect(sync).toEqual({ served: true, waiting: 0, failed: 1 });
    expect(unsynced).toBe(1);
  });
});

describe('a server that doesn’t store photos', () => {
  const asked = () => n.photos.seen.length;

  it('without Fitness: adding, seeing and deleting work, and nothing asks again until told to', async () => {
    n.photos.served = false;
    await start();
    expect(sync.served).toBe(false);
    expect(state).toBe('ready');
    await add(1);
    await add(2);
    await act(async () => photos!.edit(rows![0]!, { date: '2026-12-02', pose: 'back', note: '' }));
    await act(async () => photos!.remove(rows![1]!.id));
    expect(rows).toEqual([expect.objectContaining({ pose: 'back' })]);
    expect(await photos!.cache.load(rows![0]!.blob_sha256)).toMatchObject({ kind: 'local' });
    const before = asked();
    await settle(2500);
    expect(asked()).toBe(before);
    expect(sync).toMatchObject({ served: false, failed: 0 });
    expect(warn).not.toHaveBeenCalled();
    expect(diary.phase).toBe('idle');

    n.photos.served = true;
    await now();
    await now();
    expect(sync).toEqual({ served: true, waiting: 0, failed: 0 });
    expect(onServer(ME)).toEqual([rows![0]!.blob_sha256]);
    expect(n.photos.of(ME).images.size).toBe(1);
  });

  it('with Fitness but photos off: the same, and they upload once it’s on', async () => {
    n.photos.images = false;
    await start();
    await add(1);
    await now();
    expect(sync).toEqual({ served: false, waiting: 1, failed: 0 });
    n.photos.images = true;
    await now();
    expect(sync).toEqual({ served: true, waiting: 0, failed: 0 });
    expect(n.photos.of(ME).images.has(hashOf(1))).toBe(true);
  });
});

describe('another account', () => {
  const YOURS_HERE = '00000000-0000-4000-8000-0000000000aa';
  /** My photo that isn't sent, then someone else signs in at the same server. */
  const youAfterMe = async () => {
    addAccount(n.home, YOU, OTHER, YOURS_HERE);
    await start();
    await idle();
    n.net.at.delete(HOME);
    await add(1);
    await act(async () => session.signOut());
    n.net.at.set(HOME, n.home);
    n.photos.seen.length = 0;
    await act(async () => session.signIn(HOME, YOU, PASSWORD));
    await settle();
  };

  it('isn’t shown photos that wait, nor sends them, and can reset the phone', async () => {
    await youAfterMe();
    expect(diary).toMatchObject({ phase: 'blocked', error: { code: 'account_mismatch' } });
    expect([state, rows, unsynced]).toEqual(['other-account', null, 1]);
    expect(sync).toEqual({ served: true, waiting: 0, failed: 0 });
    expect(n.photos.seen).toEqual([]);
    expect(photoRows(raw)).toHaveLength(1);

    n.photos.seed(YOU, photoRow(5));
    await act(async () => diary.resetLocal());
    await settle();
    expect(state).toBe('ready');
    expect(rows!.map((r) => r.blob_sha256)).toEqual([hashOf(5)]);
    expect(photoFiles.list()).toEqual([]);
    expect(onServer(YOU)).toEqual([hashOf(5)]);
    expect(n.photos.of(YOU).images.size).toBe(0);
  });

  it('the first one back finds them, and they go up', async () => {
    await youAfterMe();
    await act(async () => session.signOut());
    await act(async () => session.signIn(HOME, ME, PASSWORD));
    await settle();
    expect(rows!.map((r) => r.blob_sha256)).toEqual([hashOf(1)]);
    expect(onServer(ME)).toEqual([hashOf(1)]);
    await now();
    expect(n.photos.of(ME).images.has(hashOf(1))).toBe(true);
    expect(unsynced).toBe(0);
  });

  it('takes over once everything is on the server', async () => {
    addAccount(n.home, YOU, OTHER, YOURS_HERE);
    n.photos.seed(ME, photoRow(1));
    n.photos.seed(YOU, photoRow(2));
    await start();
    await idle();
    await act(async () => session.signOut());
    await act(async () => session.signIn(HOME, YOU, PASSWORD));
    await settle();
    expect(rows!.map((r) => r.blob_sha256)).toEqual([hashOf(2)]);
    expect(onServer(YOU)).toEqual([hashOf(2)]);
  });
});

describe('changing servers', () => {
  const sayYes = async () => {
    const next = await session.openSession(AWAY, { email: YOU, password: PASSWORD });
    const found = await change!.look(next);
    return { next, found, adopt: () => change!.adopt(next, found) };
  };

  it('says how many photos would be lost, and one added since isn’t', async () => {
    await start();
    await idle();
    n.net.at.delete(HOME);
    await add(1);
    const { found, adopt } = await act(sayYes);
    expect(found).toMatchObject({ same: false, unsynced: 1 });
    await add(2);
    await expect(act(adopt)).rejects.toThrow('Something changed');
    expect(rows).toHaveLength(2);
  });

  it('a photo sync under way when the diary changes hands writes nothing to the new account', async () => {
    await start();
    await idle();
    n.photos.seed(YOU, photoRow(9));
    // A photo of mine from another device is on its way when the diary is replaced,
    const mine = photoRow(1);
    n.photos.seed(ME, mine);
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    n.photos.after = (r) => (r.what === 'sync/pull' && r.email === ME ? held : undefined);
    await now();
    expect(n.photos.seen.at(-1)!.what).toBe('sync/pull');
    // and arrives before anything was drawn again, let alone the session changed.
    let go!: () => void;
    const slow = new Promise<void>((r) => (go = r));
    const replace = SqliteStore.prototype.replaceAccount;
    const replaced = jest.spyOn(SqliteStore.prototype, 'replaceAccount').mockImplementation(async function (
      this: typeof SqliteStore.prototype,
      to,
    ) {
      await replace.call(this, to);
      await slow;
    });
    const { adopt } = await act(sayYes);
    let done!: Promise<void>;
    await act(async () => {
      done = adopt();
      await new Promise((r) => setTimeout(r, 20));
      expect(replaced).toHaveBeenCalled();
      answer();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(photoRows(raw)).toEqual([]);
    expect(rows).toBeNull();
    n.photos.seen.length = 0;
    await act(async () => {
      go();
      await done;
    });
    await settle();
    expect(session.userId).toBe(OTHER);
    expect(rows!.map((r) => r.blob_sha256)).toEqual([hashOf(9)]);
    expect(onServer(YOU)).toEqual([hashOf(9)]);
    expect(at(HOME)).toEqual([]);
  });

  it('a photo being added meanwhile isn’t added to the new account', async () => {
    await start();
    await idle();
    let made!: () => void;
    camera.resizing = new Promise<void>((r) => (made = r));
    const adding = photos!.add(picked(1), { date: '2026-12-02', pose: 'front', note: '' });
    const refused = expect(adding).rejects.toThrow('Your photos aren’t open yet');
    const { adopt } = await act(sayYes);
    await act(adopt);
    await settle();
    await act(async () => {
      made();
      await refused;
    });
    await settle();
    expect(session.userId).toBe(OTHER);
    expect(rows).toEqual([]);
    expect([...onServer(YOU), ...photoFiles.list()]).toEqual([]);
  });

  it('the same account at a new address keeps them, and sends them there', async () => {
    await start();
    await idle();
    n.net.at.delete(HOME);
    await add(1);
    n.net.at.set('http://new.lan', n.home);
    await act(async () => {
      const next = await session.openSession('http://new.lan', { email: ME, password: PASSWORD });
      const found = await change!.look(next);
      expect(found).toMatchObject({ same: true });
      await change!.adopt(next, found);
    });
    await settle();
    expect(rows).toHaveLength(1);
    expect(onServer(ME)).toEqual([hashOf(1)]);
  });

  /** The app killed after a yes: the new session waits beside the old one. */
  const killed = async () => {
    const app = await start();
    await idle();
    n.net.at.delete(HOME);
    await add(1);
    const { next, found } = await act(sayYes);
    await secureStore.setItemAsync(
      'mtmacro.next',
      JSON.stringify({
        accessToken: `access-${[...n.away.sessions.keys()].at(-1)}`,
        refreshToken: 'r',
        expiresAt: Date.now() / 1000 + 3600,
        email: YOU,
        userId: next.userId,
        serverUrl: AWAY,
        serverId: found.serverId,
      }),
    );
    n.photos.seed(YOU, photoRow(9));
    n.photos.seen.length = 0;
    return { app, found };
  };

  it('killed before the diary was replaced: mine again, photos and all', async () => {
    const { app } = await killed();
    await app.unmount();
    await openStores();
    await start();
    expect(session.userId).toBe(ACCOUNT);
    expect(rows!.map((r) => r.blob_sha256)).toEqual([hashOf(1)]);
    expect(await secureStore.getItemAsync('mtmacro.next')).toBeNull();
  });

  it.each(['the app starts', 'the provider is drawn'])(
    'killed between the two databases: cleared when %s, before anything is shown or sent',
    async (when) => {
      const { app, found } = await killed();
      await app.unmount();
      const macro = await openStores();
      await new SqliteStore(macro, macroDomain, { uuid: () => 'x', held: photosHeld }).replaceAccount(found);
      expect(photoRows(raw)).toHaveLength(1);
      if (when === 'the app starts') {
        await openStores();
        expect(photoRows(raw)).toEqual([]);
      }
      await start();
      expect(session.userId).toBe(OTHER);
      expect(rows!.map((r) => r.blob_sha256)).toEqual([hashOf(9)]);
      expect(onServer(YOU)).toEqual([hashOf(9)]);
      expect(n.photos.of(YOU).images.size).toBe(0);
      expect(photoFiles.list()).toEqual([]);
    },
  );
});

it('signed out, there are none', async () => {
  startSignedIn(false);
  await start();
  expect([state, rows, photos]).toEqual(['loading', null, null]);
});
