import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import type { Alert as AlertType } from 'react-native';
import { Alert } from 'react-native';
import { photoDomain } from '../../src/photos/domain';
import * as schema from '../../src/photos/db/schema';
import { sync_state } from '../../src/db/schema';
import { macroDomain } from '../../src/sync/domain';
import { sampleRow } from '../../test/rows';
import { sql } from 'drizzle-orm';
import { SqliteStore } from '@macrotracker/mobile-core/sync';
import { ACCOUNT } from '../../test/app';
import { AWAY, HOME, ME, OTHER, PASSWORD, YOU, startNetwork } from '../../test/network';
import { openPhotosDb, photoRow, photoRows } from '../../test/photo-kit';

/* What Settings says about photos: those that aren't on the server, what would lose them, and a server without any. */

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
let answer: 'cancel' | 'action';
let alert: jest.SpyInstance<void, Parameters<(typeof AlertType)['alert']>>;
beforeEach(async () => {
  n = await startNetwork();
  raw = await openPhotosDb();
  answer = 'cancel';
  alert = jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_t, _m, b) =>
      b?.find((x) => (x.style === 'cancel') === (answer === 'cancel'))?.onPress?.(),
    );
});
afterEach(() => jest.restoreAllMocks());

const wait = (ms = 200) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async (url: string) => {
  await renderRouter('./app', { initialUrl: url });
  await wait();
};
const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await wait();
};
/** An account's photos on this phone, not sent. */
const keep = async (count: number, accountId = ACCOUNT) => {
  let id = 0;
  const store = new SqliteStore(raw, photoDomain, {
    uuid: () => `00000000-0000-4000-9000-${String(id++).padStart(12, '0')}`,
  });
  for (let i = 0; i < count; i++) {
    const row = photoRow(i + 1, { id: `photo-${i}` });
    await store.write([{ table: 'fit_progress_photos', op: 'upsert', row }], { accountId });
  }
  n.db
    .insert(sync_state)
    .values({ id: 1, account_id: accountId, cursor: 0, bootstrapped: true } as never)
    .run();
};

it('photos that wait count beside the changes, and Sync Now sends them', async () => {
  await keep(2);
  n.net.at.delete(HOME);
  await open('/settings');
  expect(screen.getByRole('button', { name: `${ME}, Offline · 2 changes not synced` })).toBeTruthy();
  await act(async () => router.navigate('/account'));
  await fireEvent.press(screen.getByTestId('settings-sign-out'));
  await wait();
  expect(alert.mock.calls[0]![1]).toMatch(/^2 changes haven’t synced\. They stay on this phone/);
  await act(async () => router.navigate('/server'));
  await wait();
  expect(screen.getByLabelText('Not Synced: 2 changes')).toBeTruthy();
  n.net.at.set(HOME, n.home);
  await fireEvent.press(screen.getByTestId('server-sync'));
  await wait();
  expect(Object.keys(n.photos.of(ME).rows.snapshot())).toHaveLength(2);
  expect(screen.getByLabelText('Not Synced: None')).toBeTruthy();
  expect(screen.queryByText(/doesn’t store/)).toBeNull();
});

it('a server without photos: one calm line, and nothing is said to wait', async () => {
  n.photos.served = false;
  await keep(2);
  await open('/settings');
  expect(screen.getByRole('button', { name: `${ME}, Synced just now` })).toBeTruthy();
  await act(async () => router.navigate('/server'));
  await wait();
  expect(screen.getByLabelText('Status: Connected')).toBeTruthy();
  expect(screen.getByLabelText('Not Synced: None')).toBeTruthy();
  expect(screen.getAllByText('Photos stay on this phone. Your server doesn’t store them.')).toHaveLength(1);
  await act(async () => router.back());
  await press(new RegExp(`^${ME}`));
  await fireEvent.press(screen.getByTestId('settings-sign-out'));
  await wait();
  expect(alert).not.toHaveBeenCalled();
  expect(photoRows(raw)).toHaveLength(2);
});

describe('another account’s photos', () => {
  it('Reset says how many would go: Cancel keeps them, a yes deletes them', async () => {
    await keep(2, OTHER);
    await open('/settings');
    expect(screen.getByText('This phone still has another account’s diary.')).toBeTruthy();
    await press('Reset This Phone’s Sync Data');
    expect(alert.mock.calls[0]![1]).toBe(
      'This deletes the diary, foods, recipes and photos on this phone, including 2 photos not uploaded yet from the other account, then syncs this account.',
    );
    expect(photoRows(raw)).toHaveLength(2);
    expect(raw.select().from(schema.sync_outbox).all()).toHaveLength(2);
    answer = 'action';
    await press('Reset This Phone’s Sync Data');
    expect(photoRows(raw)).toEqual([]);
    expect(screen.queryByText('This phone still has another account’s diary.')).toBeNull();
  });
});

it('Reset doesn’t claim to know when the photos can’t be read', async () => {
  const store = new SqliteStore(n.db, macroDomain, { uuid: () => '00000000-0000-4000-9000-000000000001' });
  await store.write([{ table: 'foods', op: 'upsert', row: sampleRow('foods') }], { accountId: OTHER });
  raw.run(sql`alter table device_kv rename to gone`);
  try {
    await open('/settings');
    await press('Reset This Phone’s Sync Data');
    expect(alert.mock.calls[0]![1]).toMatch(
      /including 1 unsynced change \(and any photos not uploaded yet, which couldn’t be counted\) from the other account/,
    );
  } finally {
    raw.run(sql`alter table gone rename to device_kv`);
  }
});

it('photos the server refused count beside the diary’s changes', async () => {
  await keep(0);
  raw
    .insert(schema.sync_rejected)
    .values({
      change_id: 'c',
      tbl: 'fit_progress_photos',
      row_id: 'x',
      code: 'invalid',
      message: 'no',
      at: '2026-12-01T00:00:00.000Z',
    } as never)
    .run();
  await open('/server');
  expect(screen.getByLabelText('Refused by the Server: 1 change')).toBeTruthy();
});

describe('Change Server', () => {
  const change = async () => {
    await fireEvent.changeText(screen.getByLabelText('Server'), AWAY);
    await fireEvent.changeText(screen.getByLabelText('Email'), YOU);
    await fireEvent.changeText(screen.getByLabelText('Password'), PASSWORD);
    await fireEvent.press(screen.getByTestId('sign-in-submit'));
    await wait();
  };
  it('says how many photos would be lost, a server without photos too', async () => {
    n.photos.served = false;
    await keep(2);
    await open('/change-server');
    await change();
    expect(alert.mock.calls[0]![1]).toMatch(/2 photos on this phone haven’t synced and will be lost\.$/);
    expect(photoRows(raw)).toHaveLength(2);
    answer = 'action';
    await change();
    expect(photoRows(raw)).toEqual([]);
  });
});
