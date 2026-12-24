import { router } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import type * as app from '../../test/app';
import { sheetCount } from '../../test/kit';
import { press } from '../../test/log-kit';
import { HOME, startNetwork } from '../../test/network';
import { type OldAppDb, oldApp } from '../../test/old-app';
import * as files from '../../test/phone-files';
import { profileRow } from '../../test/plan-rows';

/*
 * Moving from the old app (the real screen, folder and sync) into an account
 * that had nothing yet: setup stays away during the move, and after it.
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
jest.mock('@macrotracker/native-ui', () => jest.requireActual<{ kit: object }>('../../test/kit').kit);

const wait = (ms = 300) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

let n: Awaited<ReturnType<typeof startNetwork>>;
let old: OldAppDb;
beforeEach(async () => {
  n = await startNetwork();
  files.phone.freeSpace = 10e9;
  old = await oldApp();
  old.connect();
});

/** The move screen, opened from Settings before the old app has sent anything. */
const openMove = async () => {
  await renderRouter('./app', { initialUrl: '/move-from-old-app' });
  await wait(5000);
  expect(n.mine.calls.status).toBeGreaterThan(0); // synced: an account with no profile
  expect(screen).toHavePathname('/move-from-old-app');
};
/** The old app sends its profile, as its Sync Now does. */
const sendProfile = () => {
  const row = profileRow();
  old.synced(() => old.put('user_profile', row));
  n.mine.bootstrap({ schema_version: 11, rows: [{ table: 'user_profile', row }] });
  old.run('update sync_control set cursor = ?', [n.mine.rev]);
};
const choose = async () => {
  files.phone.picks = files.folderOf(old);
  await press(/^Choose/);
  await wait();
};
const leaveSettings = async () => {
  await act(async () => router.back()); // to Settings
  await act(async () => router.back());
  await wait(5000);
};

it('a finished move brings the profile, so setup never opens', async () => {
  await openMove();
  sendProfile();
  await choose();
  expect(screen.getByLabelText('Old App’s Folder, Chosen in Files')).toBeTruthy();
  expect(screen).toHavePathname('/move-from-old-app');
  await leaveSettings();
  expect(screen).toHavePathname('/');
  expect(sheetCount()).toBe(1);
});

it('leaving while the profile is still on its way waits for the sync', async () => {
  await openMove();
  sendProfile();
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  n.net.before = () => held;
  await choose();
  await leaveSettings();
  expect(screen).toHavePathname('/');
  n.net.before = null;
  go();
  await wait(5000);
  expect(screen).toHavePathname('/');
  expect(sheetCount()).toBe(1);
});

it('a move that didn’t get the account leaves setup for when the server is back', async () => {
  await openMove();
  n.net.at.delete(HOME);
  await choose();
  expect(screen.getByText('Your Account Couldn’t Be Reached')).toBeTruthy();
  expect(screen).toHavePathname('/move-from-old-app');
  await leaveSettings();
  expect(screen).toHavePathname('/');
  n.net.at.set(HOME, n.home);
  await act(async () => void (await jest.advanceTimersByTimeAsync(120_000)));
  expect(screen).toHavePathname('/setup');
});
