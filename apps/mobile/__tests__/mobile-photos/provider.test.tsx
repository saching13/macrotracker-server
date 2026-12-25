import {
  type Photos,
  PhotosProvider,
  UPLOADS_KEY,
  photoUploadsHeld,
  usePhotos,
  useUploads,
} from '@macrotracker/mobile-photos';
import { device_kv } from '@macrotracker/mobile-photos/tables';
import {
  FakePhotoServer,
  MemoryFiles,
  jpeg,
  sha256,
  sha256Sync,
} from '@macrotracker/mobile-photos/test/photos';
import { act, render } from '@testing-library/react-native';
import { eq } from 'drizzle-orm';
import { PlainPhotos, kvDb, photoRow } from '../../test/plain-photos';
import { settle } from '../../test/timers';

/* The photo provider on a plain source: rows in an array and one table, nothing of a workout. */

jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
  digest: jest.fn(),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
}));
jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: { JPEG: 'jpeg' } }));
jest.mock('expo-image-picker', () => ({}));
let mockServer: FakePhotoServer;
jest.mock('@macrotracker/mobile-photos/transport', () => ({
  ...jest.requireActual<object>('@macrotracker/mobile-photos/transport'),
  apiPhotoTransport: () => mockServer,
}));

const DAY = '2026-12-01';
const clean = jpeg({ seed: 7 });
const sha = sha256Sync(clean);
const resize = async () => jpeg({ seed: 7, exif: true });
const session = { signedIn: true, api: {} as never, userId: 'me' };

let app: PlainPhotos;
let files: MemoryFiles;
let photos: Photos | null;
let waiting: number;
function Probe() {
  photos = usePhotos();
  waiting = useUploads().pending;
  return null;
}
const ui = (s: typeof session | { signedIn: false; api: null; userId: null } = session) => (
  <PhotosProvider source={app.source()} session={s} files={files} sha256={sha256} resize={resize}>
    <Probe />
  </PhotosProvider>
);
const flush = () => act(async () => void (await settle()));
const queued = () => {
  const row = app.db.select().from(device_kv).where(eq(device_kv.key, UPLOADS_KEY)).get();
  return ((row?.value as { items: { sha256: string }[] } | undefined)?.items ?? []).map((i) => i.sha256);
};
const add = () =>
  act(async () => {
    await photos!.add({ uri: 'file:///1.jpg', width: 3, height: 4 }, { date: DAY, pose: 'front', note: '' });
    await settle();
  });

beforeEach(async () => {
  app = new PlainPhotos(await kvDb());
  files = new MemoryFiles();
  mockServer = new FakePhotoServer();
  photos = null;
});

it('adds, edits and removes a photo through the source', async () => {
  const view = await render(ui());
  await flush();
  await add();
  expect(app.rows).toEqual([expect.objectContaining({ date: DAY, pose: 'front', blob_sha256: sha })]);
  expect(files.map.get(sha)).toEqual(clean);
  expect(mockServer.stored.get(sha)?.bytes).toEqual(clean);
  expect(queued()).toEqual([]);

  await act(async () => photos!.edit(app.rows![0]!, { date: DAY, pose: 'back', note: 'x' }));
  expect(app.rows).toEqual([expect.objectContaining({ pose: 'back', note: 'x' })]);
  await view.rerender(ui());
  await act(async () => photos!.remove(app.rows![0]!.id));
  expect(app.rows).toEqual([]);
  expect(files.map.size).toBe(0);
});

it('keeps the queue in the source’s database, where it counts as unsynced work', async () => {
  app.enabled = false;
  const view = await render(ui());
  await flush();
  await add();
  expect(mockServer.calls).toEqual([]);
  expect(queued()).toEqual([sha]);
  expect(waiting).toBe(1);
  const held = photoUploadsHeld(device_kv, () => []);
  expect(app.db.transaction((tx) => held.count(tx))).toBe(1);

  app.enabled = true;
  await view.rerender(ui());
  await flush();
  expect(mockServer.stored.has(sha)).toBe(true);
  expect(app.db.transaction((tx) => held.count(tx))).toBe(0);
});

it('forgets the queue when it’s cleared', async () => {
  app.enabled = false;
  await render(ui());
  await flush();
  await add();
  const held = photoUploadsHeld(device_kv, () => []);
  app.db.transaction((tx) => held.clear(tx));
  expect(queued()).toEqual([]);
});

it('uploads only once the rows are this account’s, looking again after a sync', async () => {
  app.account = 'someone-else';
  const view = await render(ui());
  await flush();
  await add();
  expect(mockServer.calls).toEqual([]);
  app.account = 'me';
  app.tick++;
  await view.rerender(ui());
  await flush();
  expect(mockServer.stored.has(sha)).toBe(true);
});

it('uploads once someone is signed in', async () => {
  const view = await render(ui({ signedIn: false, api: null, userId: null }));
  await flush();
  await add();
  expect(mockServer.calls).toEqual([]);
  await view.rerender(ui());
  await flush();
  expect(mockServer.stored.has(sha)).toBe(true);
});

it('keeps files while the rows aren’t read, then forgets those no row names', async () => {
  const kept = jpeg({ seed: 1 });
  const stray = jpeg({ seed: 2 });
  for (const b of [kept, stray]) await files.write(sha256Sync(b), b);
  app.rows = null;
  const view = await render(ui());
  await flush();
  expect(files.map.size).toBe(2);
  app.rows = [photoRow('a', DAY, 'front', sha256Sync(kept))];
  await view.rerender(ui());
  await flush();
  expect([...files.map.keys()]).toEqual([sha256Sync(kept)]);
});

it('says so when the database isn’t open', async () => {
  const closed = { ...app.source(), db: null };
  await render(
    <PhotosProvider source={closed} session={session} files={files} sha256={sha256} resize={resize}>
      <Probe />
    </PhotosProvider>,
  );
  await flush();
  expect(photos).toBeNull();
});

it('keeps an image it’s given, under the id it had, without its metadata', async () => {
  await render(ui());
  await flush();
  const given = jpeg({ seed: 9, exif: true });
  const input = { date: DAY, pose: 'side', note: '' } as const;
  await act(async () => {
    await photos!.addImage(given, input, 'old-id');
    await settle();
  });
  const kept = sha256Sync(jpeg({ seed: 9 }));
  expect(app.rows).toEqual([expect.objectContaining({ id: 'old-id', pose: 'side', blob_sha256: kept })]);
  expect(files.map.get(kept)).toEqual(jpeg({ seed: 9 }));
  expect(mockServer.stored.get(kept)?.bytes).toEqual(jpeg({ seed: 9 }));
  await expect(photos!.addImage(Uint8Array.of(1, 2, 3), input, 'x')).rejects.toThrow(
    'Couldn’t read that image',
  );
  expect(app.rows).toHaveLength(1);
});

it('a photo still being made smaller goes to the source it was added to', async () => {
  let made!: () => void;
  const slow = new Promise<void>((r) => (made = r));
  const resizeSlowly = async () => slow.then(() => jpeg({ seed: 7 }));
  const at = (source: PlainPhotos) => (
    <PhotosProvider
      source={source.source()}
      session={session}
      files={files}
      sha256={sha256}
      resize={resizeSlowly}
    >
      <Probe />
    </PhotosProvider>
  );
  const view = await render(at(app));
  await flush();
  const adding = photos!.add(
    { uri: 'file:///1.jpg', width: 3, height: 4 },
    { date: DAY, pose: 'front', note: '' },
  );
  const next = new PlainPhotos(await kvDb());
  await view.rerender(at(next));
  await flush();
  await act(async () => {
    made();
    await adding;
  });
  expect(next.rows).toEqual([]);
  expect(app.rows).toHaveLength(1);
});
