import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIF_GPS, jpeg, sha256Sync } from '@macrotracker/mobile-photos/test/photos';
import { stripPhotoMetadata } from '@macrotracker/shared';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { clearPhotos, openStores } from '../../src/photos/stores';
import { fit_progress_photos, sync_outbox, sync_rejected } from '../../src/photos/db/schema';
import { deletePref, readPref, writePref } from '../../src/prefs/prefs';
import type * as app from '../../test/app';
import { ME, startNetwork } from '../../test/network';
import { type OldAppDb, oldApp } from '../../test/old-app';
import * as files from '../../test/phone-files';
import { hashOf, image, openPhotosDb, photoFiles, photoRow, photoRows } from '../../test/photo-kit';

/*
 * Copying the old app's photos, as a person does it: the real route,
 * providers, databases and sync, the old app's own schema, and its folder as
 * real files. The images are generated.
 */

jest.mock('expo-secure-store', () => jest.requireActual<typeof app>('../../test/app').secureStore);
jest.mock('../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<typeof app>('../../test/app').openDb(),
}));
jest.mock('../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<typeof app>('../../test/app').bundledFoods,
}));
jest.mock('expo-file-system', () => jest.requireActual<typeof files>('../../test/phone-files').fileSystem);
jest.mock('expo-sqlite', () => jest.requireActual<typeof files>('../../test/phone-files').sqlite);

const { phone, contents, folderOf } = files;

let n: Awaited<ReturnType<typeof startNetwork>>;
let raw: Awaited<ReturnType<typeof openPhotosDb>>;
let old: OldAppDb;
let warn: jest.SpyInstance;
const write = photoFiles.write;

const settle = (ms = 300) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async () => {
  await renderRouter('./app', { initialUrl: '/move-from-old-app' });
  await settle();
};
const choose = async (dir: string) => {
  phone.picks = dir;
  await fireEvent.press(screen.getByTestId('move-choose'));
  await settle(1000);
};
const copy = async () => {
  await fireEvent.press(screen.getByTestId('move-copy-photos'));
  await settle(1000);
};
const status = () => screen.getByTestId('move-photos').props.accessibilityLabel as string;
const text = () =>
  screen
    .getAllByText(/./)
    .map((x) => String(x.props.children))
    .join('\n');
const mine = () => photoRows(raw).sort((a, b) => (a.id < b.id ? -1 : 1));
const moved = () => readPref(n.db, 'moved_photos');

const id = (i: number) => `0000000${i}-0000-4000-8000-00000000000a`;
const DATES = ['', '2026-12-03', '2026-12-02', '2026-12-01'];
const VIEWS = ['', 'front', 'side', 'back'];
const row = (i: number, over: Record<string, unknown> = {}) =>
  old.put('progress_photos', {
    id: id(i),
    local_date: DATES[i],
    view: VIEWS[i],
    file_name: `${id(i)}.jpg`,
    width: 1536,
    height: 2048,
    created_at: '2026-12-03T08:00:00.000Z',
    ...over,
  });
/** The old app's folder with its photos: 1 is the newest. */
const folder = (images: Record<string, Uint8Array>) => {
  const dir = folderOf(old);
  for (const [name, bytes] of Object.entries(images))
    writeFileSync(join(dir, 'progress_photos', name), bytes);
  return dir;
};
const three = () => {
  for (const i of [1, 2, 3]) row(i);
  return folder(Object.fromEntries([1, 2, 3].map((i) => [`${id(i)}.jpg`, jpeg({ seed: i, exif: true })])));
};
const expected = (i: number) => photoRow(i, { id: id(i), date: DATES[i], pose: VIEWS[i] as 'front' });

beforeEach(async () => {
  n = await startNetwork();
  for (const key of ['moved_photos', 'photo_poses'] as const) deletePref(n.db, key);
  raw = await openPhotosDb();
  old = await oldApp();
  old.connect();
  phone.freeSpace = 10e9;
  phone.onRead = () => undefined;
  photoFiles.write = write;
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  // Nothing about a photo is logged: no hash, id, file or folder.
  for (const call of warn.mock.calls) {
    expect(call.map(String).join(' ')).not.toMatch(/[0-9a-f]{64}|file:|\.jpg|Documents|0000-4000/);
  }
  warn.mockRestore();
});

it('copies each photo with its id, day and pose, without its metadata, and sends it', async () => {
  const dir = three();
  const before = contents(dir);
  await open();
  await choose(dir);
  expect(status()).toMatch(/3 photos to copy, 0\.1 MB/);
  expect(photoRows(raw)).toEqual([]); // nothing until asked
  await copy();
  expect(status()).toMatch(/Copied 3 photos/);
  expect(mine()).toEqual([1, 2, 3].map(expected));
  for (const i of [1, 2, 3]) {
    const stored = photoFiles.map.get(hashOf(i))!;
    expect(stored).toEqual(image(i));
    expect(stripPhotoMetadata(stored).removed).toEqual([]);
    expect(Buffer.from(stored).includes('GPS')).toBe(false);
  }
  expect(Buffer.from(jpeg({ exif: true })).includes(Buffer.from(EXIF_GPS))).toBe(true);
  expect(contents(dir)).toEqual(before);
  await settle(5000);
  expect([...n.photos.of(ME).images.keys()].sort()).toEqual([1, 2, 3].map(hashOf).sort());
  expect(Object.keys(n.photos.of(ME).rows.snapshot())).toHaveLength(3);
  expect(screen.queryByText(/still to upload/)).toBeNull();
  expect(screen.queryByTestId('move-copy-photos')).toBeNull();
  expect(text()).not.toMatch(/delet|until everything/i);
});

it('nothing in the old app: says so', async () => {
  await open();
  await choose(folderOf(old));
  expect(status()).toMatch(/None in the old app/);
  expect(screen.queryByTestId('move-copy-photos')).toBeNull();
});

it('a second time nothing is doubled, what changed here stays, and one deleted here stays deleted', async () => {
  const dir = three();
  await open();
  await choose(dir);
  await copy();
  await settle(5000);
  raw.update(fit_progress_photos).set({ pose: 'side', date: '2026-11-30' }).run();
  const edited = mine();
  await choose(dir);
  expect(status()).toMatch(/Nothing new to copy/);
  expect(mine()).toEqual(edited);

  // Deleted without a trace in the photos' database, as when its row never reached the server.
  raw.run(`delete from fit_progress_photos where id = '${id(2)}'`);
  await choose(dir);
  expect(screen.queryByTestId('move-copy-photos')).toBeNull();
  expect(text()).toMatch(/1 photo copied before and deleted since stays deleted/);
  expect(mine()).toHaveLength(2);
});

it('already in the account from another phone, or deleted there: left as it is', async () => {
  const dir = three();
  const there = photoRow(1, { id: id(1), pose: 'back', date: '2026-11-11', note: 'mine' });
  n.photos.seed(ME, there, photoRow(2, { id: id(2) }));
  n.photos.of(ME).images.set(hashOf(1), image(1));
  n.photos.of(ME).rows.push({
    schema_version: 2,
    client_now: new Date().toISOString(),
    changes: [
      {
        change_id: '00000000-0000-4000-8000-0000000000de',
        table: 'fit_progress_photos',
        id: id(2),
        op: 'delete',
        changed_at: new Date().toISOString(),
      },
    ],
  } as never);
  await open();
  await choose(dir);
  expect(status()).toMatch(/1 photo to copy/);
  expect(text()).toMatch(/1 is here already/);
  await copy();
  expect(mine()).toEqual([there, expected(3)]);
  await settle(5000);
  expect(n.photos.of(ME).rows.snapshot()).not.toHaveProperty([`fit_progress_photos:${id(2)}`]);
  expect(mine()).toHaveLength(2);
});

it('in the account, but its image is nowhere: brings the image and leaves the row alone', async () => {
  const dir = three();
  const there = photoRow(1, { id: id(1), pose: 'back', date: '2026-11-11', note: 'mine' });
  n.photos.seed(ME, there);
  await open();
  await choose(dir);
  expect(status()).toMatch(/3 photos to copy/);
  await copy();
  expect(mine()[0]).toEqual(there);
  expect(photoFiles.map.get(hashOf(1))).toEqual(image(1));
  await settle(5000);
  expect(n.photos.of(ME).images.has(hashOf(1))).toBe(true);
});

it('missing, empty and unreadable files are listed by day and pose, and the rest is copied', async () => {
  for (const i of [1, 2, 3]) row(i);
  row(4, { id: id(4), local_date: '2026-11-04', view: 'front' });
  row(5, { id: id(5), local_date: 'someday', view: 'side' });
  const dir = folder({
    [`${id(1)}.jpg`]: jpeg({ seed: 1 }),
    [`${id(3)}.jpg`]: jpeg({ seed: 3 }).slice(0, 40),
    [`${id(4)}.jpg`]: jpeg({ seed: 4 }),
    [`${id(5)}.jpg`]: jpeg({ seed: 5 }),
  });
  phone.onRead = (name) => {
    if (name.startsWith(id(4))) throw new Error(`file://${dir}/${name} can’t be opened`);
  };
  await open();
  await choose(dir);
  await copy();
  expect(mine()).toEqual([expected(1)]);
  expect(status()).toMatch(/Copied 1 photo/);
  expect(screen.getByRole('header', { name: '4 Photos Not Copied' })).toBeTruthy();
  expect(screen.getByLabelText(/^Side, Dec 2, 2026, Its file isn’t in the old app’s folder/)).toBeTruthy();
  expect(screen.getByLabelText(/^Back, Dec 1, 2026, Its file is damaged/)).toBeTruthy();
  expect(screen.getByLabelText(/^Front, Nov 4, 2026, .*couldn’t be read/)).toBeTruthy();
  expect(screen.getByLabelText(/^Side, unknown day, /)).toBeTruthy();
  expect(moved()).toEqual([id(1)]);
  expect(text()).not.toMatch(/file:|\.jpg/);

  // Once it can be read, it's copied.
  phone.onRead = () => undefined;
  await choose(dir);
  await copy();
  expect(mine().map((r) => r.id)).toEqual([id(1), id(4)]);
});

it.each(['../secret.jpg', '..%2Fsecret.jpg', '/etc/passwd', '..', '', 'sub'])(
  'a file name never leads out of the photos’ folder: %s',
  async (name) => {
    row(1, { file_name: name });
    const dir = folder({});
    writeFileSync(join(dir, 'secret.jpg'), jpeg({ seed: 9 }));
    mkdirSync(join(dir, 'progress_photos', 'sub'));
    const read: string[] = [];
    phone.onRead = (f) => void read.push(f);
    await open();
    await choose(dir);
    expect(screen.queryByTestId('move-copy-photos')).toBeNull();
    expect(screen.getByRole('header', { name: '1 Photo Not Copied' })).toBeTruthy();
    expect(read).toEqual([]);
    expect(photoRows(raw)).toEqual([]);
  },
);

it('stopped at the second of three by leaving: the next run goes on with the rest', async () => {
  const dir = three();
  await open();
  await choose(dir);
  let go = () => undefined as void;
  photoFiles.write = async (sha, bytes) => {
    if (sha === hashOf(2)) await new Promise<void>((r) => (go = r));
    await write(sha, bytes);
  };
  await fireEvent.press(screen.getByTestId('move-copy-photos'));
  await settle();
  expect(status()).toMatch(/Copying 2 of 3/);
  expect(moved()).toEqual([id(1)]);
  await screen.unmount();
  go();
  await jest.advanceTimersByTimeAsync(1000);
  expect(mine().map((r) => r.id)).not.toContain(id(3));

  photoFiles.write = write;
  await open();
  await choose(dir);
  expect(status()).toMatch(/to copy/);
  await copy();
  expect(mine()).toEqual([1, 2, 3].map(expected));
  expect([...moved()!].sort()).toEqual([1, 2, 3].map(id));
});

it('killed after the row was written: its image is checked, and still sent', async () => {
  const dir = three();
  // As it's left by an app killed there: the row and the image, but no upload and no id kept.
  raw.insert(fit_progress_photos).values(expected(1)).run();
  raw.insert(fit_progress_photos).values(expected(2)).run();
  photoFiles.map.set(hashOf(1), image(1));
  photoFiles.map.set(hashOf(2), image(2).slice(0, 30)); // half a file
  await open();
  await choose(dir);
  expect(status()).toMatch(/2 photos to copy/);
  await copy();
  expect(photoFiles.map.get(hashOf(2))).toEqual(image(2));
  await settle(5000);
  expect([...n.photos.of(ME).images.keys()].sort()).toEqual([1, 2, 3].map(hashOf).sort());
});

it('an image that doesn’t read back as it was written isn’t counted, nor its id kept', async () => {
  const dir = three();
  photoFiles.write = (sha, bytes) => write(sha, sha === hashOf(2) ? bytes.slice(0, 30) : bytes);
  await open();
  await choose(dir);
  await copy();
  expect(screen.getByText('Copying Photos Stopped')).toBeTruthy();
  expect(text()).toMatch(/1 photo is copied/);
  expect(moved()).toEqual([id(1)]);
  expect(photoFiles.has(hashOf(2))).toBe(false);

  photoFiles.write = write;
  await copy(); // offered again, without choosing the folder
  expect(mine()).toEqual([1, 2, 3].map(expected));
  expect(photoFiles.map.get(hashOf(2))).toEqual(image(2));
});

it('no room left: stops, says how far it got, and goes on once there is', async () => {
  const dir = three();
  await open();
  await choose(dir);
  photoFiles.write = async (sha, bytes) => {
    if (sha === hashOf(2)) throw new Error('No space left on device');
    await write(sha, bytes);
  };
  await copy();
  expect(screen.getByText('Copying Photos Stopped')).toBeTruthy();
  expect(moved()).toEqual([id(1)]);
  photoFiles.write = write;
  phone.freeSpace = 1e6;
  await copy();
  expect(screen.getByText('Not Enough Space')).toBeTruthy();
  expect(mine()).toEqual([expected(1)]);
  phone.freeSpace = 10e9;
  await copy();
  expect(mine()).toEqual([1, 2, 3].map(expected));
  expect(screen.queryByText('Not Enough Space')).toBeNull();
});

it('a double tap copies once, one photo at a time', async () => {
  const dir = three();
  await open();
  await choose(dir);
  const read: string[] = [];
  phone.onRead = (f) => void read.push(f);
  const button = screen.getByTestId('move-copy-photos');
  await act(async () => {
    (button.props.onClick as (e: object) => void)({ stopPropagation: () => undefined });
    (button.props.onClick as (e: object) => void)({ stopPropagation: () => undefined });
  });
  await settle(1000);
  expect(read).toEqual([1, 2, 3].map((i) => `${id(i)}.jpg`));
});

it('a server without photos: copied all the same, and says they stay here', async () => {
  n.photos.served = false;
  const dir = three();
  await open();
  await choose(dir);
  await copy();
  expect(mine()).toHaveLength(3);
  expect(text()).toMatch(/Photos stay on this phone\. Your server doesn’t store them\./);
});

it('says how many are still to upload', async () => {
  const dir = three();
  await open();
  await choose(dir);
  n.net.at.clear();
  await copy();
  expect(text()).toMatch(/3 photos are still to upload/);
});

it('without a finished photo sync nothing is copied, and the diary is still checked', async () => {
  const dir = three();
  const { fetch } = n.photos;
  let broken = false;
  global.fetch = (async (input: Request) =>
    broken && input.url.includes('/fitness/')
      ? new Response('{"error":{"code":"internal","message":"x"}}', { status: 500 })
      : fetch(input)) as typeof global.fetch;
  await open();
  broken = true;
  await choose(dir);
  expect(screen.getByText(/^Everything matches/)).toBeTruthy();
  expect(screen.getByText('Your Photos Couldn’t Be Synced')).toBeTruthy();
  expect(screen.queryByTestId('move-copy-photos')).toBeNull();
});

it('the server refused a photo’s row, which took it off this phone: it’s offered again', async () => {
  const dir = three();
  writePref(n.db, 'moved_photos', [1, 2, 3].map(id));
  raw
    .insert(sync_rejected)
    .values({ change_id: 'c', tbl: 'fit_progress_photos', row_id: id(1), code: 'x', message: '', at: 'now' })
    .run();
  await open();
  await choose(dir);
  expect(status()).toMatch(/1 photo to copy/);
});

describe('the photos here were cleared (a reset)', () => {
  it('those that were here can be copied again, and those deleted before stay deleted', async () => {
    await openStores();
    writePref(n.db, 'moved_photos', [id(1), id(2)]);
    raw.insert(fit_progress_photos).values(expected(1)).run();
    await clearPhotos();
    expect(moved()).toEqual([id(2)]);
    await clearPhotos(); // done again, as after being killed
    expect(moved()).toEqual([id(2)]);
    expect(raw.select().from(sync_outbox).all()).toEqual([]);
  });
});

describe('the poses it takes', () => {
  const set = (value: string) => old.put('app_meta', { key: 'body_photo_views', value });
  it('are used here when nobody chose any', async () => {
    set('["side","front","odd"]');
    await open();
    await choose(folderOf(old));
    expect(readPref(n.db, 'photo_poses')).toEqual(['front', 'side']);
  });
  it('don’t replace a choice made here', async () => {
    set('["side"]');
    writePref(n.db, 'photo_poses', ['back']);
    await open();
    await choose(folderOf(old));
    expect(readPref(n.db, 'photo_poses')).toEqual(['back']);
  });
  it.each(['[]', 'oops', '{}', '["front","side","back"]'])('change nothing: %s', async (value) => {
    set(value);
    await open();
    await choose(folderOf(old));
    expect(readPref(n.db, 'photo_poses')).toBeNull();
    expect(screen.queryByTestId('move-problem')).toBeNull();
  });
});

it('another account’s photos are never offered', async () => {
  old.connect({ account_id: 'someone-else' });
  const dir = three();
  await open();
  await choose(dir);
  expect(screen.queryByTestId('move-photos')).toBeNull();
  expect(photoRows(raw)).toEqual([]);
});

it('the photos’ folder is gone: every photo is listed, none claimed', async () => {
  const dir = three();
  rmSync(join(dir, 'progress_photos'), { recursive: true });
  await open();
  await choose(dir);
  expect(screen.getByRole('header', { name: '3 Photos Not Copied' })).toBeTruthy();
  expect(sha256Sync(image(1))).toBe(hashOf(1));
  expect(moved()).toBeNull();
});
