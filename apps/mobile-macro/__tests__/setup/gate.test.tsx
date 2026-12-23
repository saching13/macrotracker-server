import type * as NativeUi from '@macrotracker/native-ui';
import { router } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import type { MacroData } from '../../src/data/macro-data';
import type * as Provider from '../../src/data/provider';
import { prefs } from '../../src/db/schema';
import { writePref } from '../../src/prefs/prefs';
import { ACCOUNT, startSignedIn } from '../../test/app';
import { sheetCount } from '../../test/kit';
import { press } from '../../test/log-kit';
import { HOME, OTHER, YOU, addAccount, startNetwork } from '../../test/network';
import { markSynced, profileRow } from '../../test/plan-rows';

/* When setup opens by itself, in the whole app with a server that answers. */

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
let mockData: MacroData | null;
jest.mock('@macrotracker/native-ui', () => {
  const real = jest.requireActual<{ kit: typeof NativeUi }>('../../test/kit').kit;
  return {
    ...real,
    HeaderActions: function Buttons(p: Parameters<typeof real.HeaderActions>[0]) {
      mockData = jest.requireActual<typeof Provider>('../../src/data/provider').useMacroData();
      return real.HeaderActions(p);
    },
  };
});

let n: Awaited<ReturnType<typeof startNetwork>>;
beforeEach(async () => {
  n = await startNetwork();
  n.db.delete(prefs).run();
});

const wait = (ms = 300) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async (url = '/') => {
  await renderRouter('./app', { initialUrl: url });
  await wait();
};
const inAccount = (row = profileRow()) =>
  n.mine.bootstrap({ schema_version: 11, rows: [{ table: 'user_profile', row }] });
/** What `hold` returns lets the server answer again. */
const hold = () => {
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  n.net.before = () => held;
  return async () => {
    n.net.before = null;
    go();
    await wait();
  };
};

it('opens once the first sync shows an account without a profile, over the tab that’s open', async () => {
  const release = hold();
  await open('/diary');
  expect(screen).toHavePathname('/diary');
  await release();
  expect(screen).toHavePathname('/setup');
  expect(sheetCount()).toBe(2);
  await press('Close');
  await wait(60_000);
  expect(screen).toHavePathname('/diary');
});

it('never opens for an account with a profile', async () => {
  inAccount();
  await open();
  await wait(5000);
  expect(screen).toHavePathname('/');
});

it('never opens while the server can’t be reached before the first sync', async () => {
  n.net.at.delete(HOME);
  await open();
  await wait(5000);
  expect(screen).toHavePathname('/');
});

it('offline, waits: a profile made elsewhere since the last sync would be replaced', async () => {
  n.net.at.delete(HOME);
  markSynced({ db: n.db, changed: () => undefined } as never);
  inAccount();
  await open();
  expect(screen).toHavePathname('/');
  n.net.at.set(HOME, n.home);
  await wait(120_000);
  expect(screen).toHavePathname('/');
});

it('waits for this sync when the profile may be on its way', async () => {
  markSynced({ db: n.db, changed: () => undefined } as never);
  inAccount();
  const release = hold();
  await open();
  expect(screen).toHavePathname('/');
  await release();
  expect(screen).toHavePathname('/');
  await wait(5000);
  expect(screen).toHavePathname('/');
});

it('waits for an open sheet to close', async () => {
  await open('/settings');
  expect(screen).toHavePathname('/settings');
  await act(async () => router.back());
  await wait();
  expect(screen).toHavePathname('/setup');
});

it('waits for Choose a Date in the Diary too', async () => {
  await open('/diary-date');
  expect(screen).toHavePathname('/diary-date');
  await act(async () => router.back());
  await wait();
  expect(screen).toHavePathname('/setup');
});

it('a link to setup, closed, isn’t opened again', async () => {
  await open('/setup');
  expect(sheetCount()).toBe(2);
  await press('Close');
  await wait(5000);
  expect(screen).toHavePathname('/');
});

it('stays away from an account that skipped it, but not from another on the same phone', async () => {
  writePref(n.db, 'setup_skipped', [ACCOUNT]);
  await open();
  expect(screen).toHavePathname('/');
  await screen.unmount();

  addAccount(n.home, YOU, OTHER, '00000000-0000-4000-8000-0000000000aa'); // the same server
  startSignedIn(true, OTHER);
  n.home.sessions.set('Bearer a', { email: YOU, live: true });
  await open();
  expect(screen).toHavePathname('/setup');
});

it('after a Reset, waits for the whole account again', async () => {
  inAccount();
  await open();
  const release = hold();
  await act(async () => {
    // As Reset does: the store's rows go, and with them that the account was here.
    n.db.run('delete from user_profile');
    n.db.run('delete from sync_state');
    mockData!.changed(['user_profile', 'sync_state']);
  });
  await wait();
  expect(screen).toHavePathname('/');
  await release();
  expect(screen).toHavePathname('/');
});
