import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';
import { screen } from 'expo-router/testing-library';
import type { ReactNode } from 'react';
import type * as LatestModule from '../../../src/photos/ui/latest-photos';
import { macroDomain } from '../../../src/sync/domain';
import { ACCOUNT, openDb } from '../../../test/app';
import { openApp } from '../../../test/log-kit';
import { startNetwork } from '../../../test/network';
import { dataOver, seedPlan } from '../../../test/plan-rows';

/* The photo screens when the photos' database can't be opened: what to do, and nothing that would lose them. */

jest.mock(
  'expo-secure-store',
  () => jest.requireActual<{ secureStore: object }>('../../../test/app').secureStore,
);
jest.mock('../../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<{ openDb: () => unknown }>('../../../test/app').openDb(),
}));
jest.mock('../../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<{ bundledFoods: object }>('../../../test/app').bundledFoods,
}));
jest.mock('../../../src/photos/db/client', () => ({
  openPhotosDb: () => Promise.reject(new Error('unable to open')),
}));
jest.mock('@macrotracker/native-ui', () => jest.requireActual<{ kit: object }>('../../../test/kit').kit);
let mockAlone: ReactNode = null;
jest.mock('../../../src/body/body-screen', () => ({ BodyScreen: () => mockAlone }));

beforeEach(async () => {
  await startNetwork();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const db = (await openDb()) as SyncDb;
  const store = new SqliteStore<SyncTable>(db, macroDomain, { uuid: () => crypto.randomUUID() });
  await seedPlan(dataOver(db, store, { accountId: ACCOUNT }));
});
afterEach(() => jest.restoreAllMocks());

const said = () => {
  expect(
    screen.getAllByText(/^The photos on this phone couldn’t be opened\..*Don’t delete the app/),
  ).toHaveLength(1);
  expect(screen.queryByText(/unable to open/)).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Take Photo' })).toBeNull();
};

it.each(['/photos', '/photos/a', '/compare', '/photo?id=a'])('%s says so', async (url) => {
  await openApp(url);
  said();
});

it('the photo editor can still be closed', async () => {
  await openApp('/photo?id=a');
  expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
});

it('Body says so too', async () => {
  const { LatestPhotos } = jest.requireActual<typeof LatestModule>('../../../src/photos/ui/latest-photos');
  mockAlone = <LatestPhotos />;
  await openApp('/body');
  said();
});
