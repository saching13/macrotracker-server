import { mkdirSync, writeFileSync } from 'node:fs';
import { SyncHttpError } from '@macrotracker/mobile-core/sync';
import { FakeServer } from '@macrotracker/mobile-core/test/fake-server';
import { MACRO_SYNC, type SyncTable } from '@macrotracker/shared';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { readPref, readReminders, writePref } from '../../src/prefs/prefs';
import * as app from '../../test/app';
import { type OldAppDb, oldApp } from '../../test/old-app';
import { phoneHealth } from '../../test/health-device';
import * as files from '../../test/phone-files';
import { phone as notifications } from '../../test/reminder-device';
import { sampleRow } from '../../test/rows';

/*
 * Settings › Move From the Old App, as a person uses it: the real route,
 * providers, database and sync engine, against a fake server, with the old
 * app's folder as real files.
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

const { phone, contents, folderOf, leftovers } = files;

let server: FakeServer<SyncTable>;
let offline = false;
/** While set, the server doesn't answer. */
let hang: Promise<never> | null = null;
let old: OldAppDb;

/** The fake server's four addresses, as HTTP. */
const serve = async (input: RequestInfo | URL): Promise<Response> => {
  if (hang) await hang;
  if (offline) throw new TypeError('offline');
  const req = input as Request;
  const url = new URL(req.url);
  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const body = req.method === 'POST' ? ((await req.json()) as never) : undefined;
  try {
    switch (url.pathname) {
      case '/macro/v1/sync/status':
        return answer(200, server.status());
      case '/macro/v1/sync/push':
        return answer(200, server.push(body!));
      case '/macro/v1/sync/pull':
        return answer(
          200,
          server.pull(Number(url.searchParams.get('since')), Number(url.searchParams.get('limit'))),
        );
      case '/macro/v1/sync/bootstrap':
        return answer(200, server.bootstrap(body!));
    }
  } catch (e) {
    if (e instanceof SyncHttpError) return answer(e.status, { error: { code: e.code, message: e.message } });
    throw e;
  }
  return answer(404, { error: { code: 'not_found', message: 'Not found' } });
};

/** Puts a row in the account, as any device would. */
const account = (table: SyncTable, row: Record<string, unknown>) => {
  server.bootstrap({ schema_version: 11, rows: [{ table, row }] } as never);
  return row;
};

const settle = () => act(async () => void (await jest.advanceTimersByTimeAsync(300)));
const open = async () => {
  await renderRouter('./app', { initialUrl: '/move-from-old-app' });
  await settle();
};
const choose = async (dir: string | null) => {
  phone.picks = dir;
  await fireEvent.press(screen.getByTestId('move-choose'));
  await settle();
};
const text = () =>
  screen
    .getAllByText(/./)
    .map((n) => String(n.props.children))
    .join('\n');

beforeEach(async () => {
  notifications.reset();
  phoneHealth.reset();
  server = new FakeServer<SyncTable>({ def: MACRO_SYNC, now: Date.now, accountId: app.ACCOUNT });
  offline = false;
  hang = null;
  global.fetch = jest.fn(serve) as typeof fetch;
  app.startSignedIn(true);
  phone.freeSpace = 10e9;
  old = await oldApp();
  old.connect();
  const db = await app.openDb();
  // One database for the file: start each test with an empty one.
  for (const { name } of db.all<{ name: string }>(
    `select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '%migrations%'`,
  )) {
    db.run(`delete from ${name}`);
  }
});

it('checks, copies what never syncs, and leaves the old app and the account alone', async () => {
  const entry = account('log_entries', sampleRow('log_entries', { food_id: 'indb-1' }));
  old.synced(() => old.put('log_entries', entry));
  old.run('update sync_control set cursor = ?', [server.rev]);
  old.reference('indb', 'indb-1', 'Made-up curry', true);
  old.reference('usda', 'u1', 'Bananas, raw', true);
  old.indb(true);
  const dir = folderOf(old);
  const before = contents(dir);
  const rev = server.rev;

  await open();
  await choose(dir);
  expect(screen.getByLabelText('Old App’s Folder, Chosen in Files')).toBeTruthy();
  expect(screen.getByText('Everything matches: 1 diary entry')).toBeTruthy();
  expect(screen.getByText('2 stars and 1 Indian recipe to copy. They never sync.')).toBeTruthy();

  await fireEvent.press(screen.getByTestId('move-copy'));
  expect(screen.getByText('Copied 2 stars and 1 Indian recipe')).toBeTruthy();
  expect(screen.queryByTestId('move-copy')).toBeNull();

  await choose(dir);
  expect(screen.getByText('Nothing new to copy')).toBeTruthy();
  expect(contents(dir)).toEqual(before);
  expect(leftovers()).toEqual([]);
  await settle();
  expect(server.rev).toBe(rev);
});

it('lists what the old app hasn’t sent, and matches once it has', async () => {
  const entry = sampleRow('log_entries', { food_id: null });
  old.put('log_entries', entry);
  await open();
  await choose(folderOf(old));
  expect(screen.getByLabelText('Check Against Your Account, 1 difference')).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Only in the Old App' })).toBeTruthy();
  expect(screen.getByLabelText(/^1 diary entry, Quick Add, Dec 1, 2026 at 8:30/)).toBeTruthy();
  expect(text()).toMatch(/This is still waiting to sync in the old app/);
  expect(text()).toMatch(/tap “Sync now”/);
  // Only the old app may send it.
  expect(server.rows.size).toBe(0);

  account('log_entries', entry);
  old.run('delete from sync_outbox');
  old.run('update sync_control set cursor = ?', [server.rev]);
  await choose(folderOf(old));
  expect(screen.getByText('Everything matches: 1 diary entry')).toBeTruthy();
  expect(screen.queryByRole('header', { name: 'What to Do' })).toBeNull();
});

it('without the server there’s no check: says so, and works when it’s back', async () => {
  await open();
  offline = true;
  await choose(folderOf(old));
  expect(screen.getByText('Your Account Couldn’t Be Reached')).toBeTruthy();
  expect(screen.queryByTestId('move-phone-only')).toBeNull();
  expect(leftovers()).toEqual([]);
  offline = false;
  await choose(folderOf(old));
  expect(screen.queryByTestId('move-problem')).toBeNull();
  expect(screen.getByText(/^Everything matches/)).toBeTruthy();
});

it('another account’s old app is refused before anything is offered', async () => {
  old.connect({ account_id: 'someone-else', email: 'them@example.com' });
  old.reference('usda', 'u1', 'Bananas, raw', true);
  await open();
  await choose(folderOf(old));
  expect(screen.getByText('The Old App Belongs to Another Account')).toBeTruthy();
  expect(text()).toMatch(/them@example\.com.*signed in as me@example\.com/);
  expect(screen.queryByTestId('move-copy')).toBeNull();
});

it('Cancel, a wrong folder and a wrong version each say what to do', async () => {
  await open();
  await choose(null);
  expect(screen.getByText('No Folder Was Opened')).toBeTruthy();
  await choose(files.oldFolder({ 'notes.txt': 'x' }));
  expect(screen.getByText('This Isn’t the Old App’s Folder')).toBeTruthy();
  old.run('pragma user_version = 10');
  await choose(folderOf(old));
  expect(screen.getByText('The Old App Is Out of Date')).toBeTruthy();
  expect(leftovers()).toEqual([]);
});

it('Indian recipes switched off there: says why some entries have no name', async () => {
  old.reference('indb', 'indb-1', 'Made-up curry');
  old.indb(false);
  old.synced(() => old.put('log_entries', sampleRow('log_entries', { food_id: 'indb-1' })));
  await open();
  await choose(folderOf(old));
  expect(
    screen.getByText(/switched off in the old app, but your diary or recipes use 1 of them/),
  ).toBeTruthy();
  expect(screen.queryByTestId('move-copy')).toBeNull();
});

it('leaving while it syncs ends it quietly', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await open();
  let answer = () => undefined as void;
  hang = new Promise((_, no) => (answer = () => no(new TypeError('late'))));
  await choose(folderOf(old));
  expect(screen.getByLabelText('Check Against Your Account, Syncing your account…')).toBeTruthy();
  expect(leftovers()).toEqual([]); // already read and deleted
  await screen.unmount();
  answer();
  await jest.advanceTimersByTimeAsync(300);
  expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/^move/), expect.anything());
  warn.mockRestore();
});

it('the app’s start deletes a copy left behind', async () => {
  mkdirSync(`${phone.cache}/move-from-old-app/x`, { recursive: true });
  writeFileSync(`${phone.cache}/move-from-old-app/x/macro_tracker.sqlite`, 'left');
  await open();
  expect(leftovers()).toEqual([]);
});

describe('the last steps', () => {
  const put = (meta: Record<string, string>) => {
    for (const [key, value] of Object.entries(meta)) old.put('app_meta', { key, value });
  };
  const both = {
    reminder_daily_enabled: 'true',
    reminder_daily_time: '07:30',
    reminder_targets_enabled: 'true',
  };

  it('uses the old app’s times, then says to turn them off there', async () => {
    put(both);
    await open();
    await choose(folderOf(old));
    expect(screen.getByText('Log Your Food at 7:30 AM and Weekly Check-In')).toBeTruthy();
    expect(text()).not.toMatch(/Turn them off/);
    await fireEvent.press(screen.getByTestId('move-use-reminders'));
    await settle();
    expect(readReminders(await app.openDb())).toEqual({ daily: true, time: '07:30', checkIn: true });
    expect(notifications.planned.get('daily')).toMatchObject({ time: '07:30' });
    expect(text()).toMatch(/Turn them off in the old app’s settings/);
    expect(screen.queryByTestId('move-use-reminders')).toBeNull();
  });

  it('refused: nothing is turned on, and it says how to allow it', async () => {
    notifications.answer = false;
    put(both);
    await open();
    await choose(folderOf(old));
    await fireEvent.press(screen.getByTestId('move-use-reminders'));
    await settle();
    expect(readReminders(await app.openDb()).daily).toBe(false);
    expect(screen.getByText('Open Settings')).toBeTruthy();
    expect(screen.getByTestId('move-use-reminders')).toBeTruthy();
    expect(text()).not.toMatch(/Turn them off/);
  });

  it('keeps on what was on here already', async () => {
    writePref(await app.openDb(), 'reminders', { daily: true, time: '21:15', checkIn: false });
    put({ reminder_targets_enabled: 'true' });
    await open();
    await choose(folderOf(old));
    await fireEvent.press(screen.getByTestId('move-use-reminders'));
    await settle();
    expect(readReminders(await app.openDb())).toEqual({ daily: true, time: '21:15', checkIn: true });
  });

  it('with none on there and Health off, there’s nothing to do', async () => {
    await open();
    await choose(folderOf(old));
    expect(screen.getByText('None are on')).toBeTruthy();
    expect(screen.queryByTestId('move-use-reminders')).toBeNull();
    expect(screen.queryByRole('header', { name: 'Apple Health' })).toBeNull();
  });

  it('Apple Health: says to turn it off there first, and its left-out weigh-ins are kept: the latest 1,000, once each', async () => {
    const ids = Array.from({ length: 1000 }, (_, i) => `w${i}`);
    put({ health_enabled: 'true', health_ignored_imports: JSON.stringify(ids) });
    writePref(await app.openDb(), 'health_ignored_imports', ['before', 'w5']);
    await open();
    await choose(folderOf(old));
    await choose(folderOf(old));
    expect(screen.getByText(/^Turn it off there first/)).toBeTruthy();
    const kept = readPref(await app.openDb(), 'health_ignored_imports')!;
    expect(kept).toHaveLength(1000);
    expect(new Set(kept).size).toBe(1000);
    expect(kept.at(-1)).toBe('w999');
    expect(text()).not.toMatch(/delete the old app|remove the old app/i);
    await fireEvent.press(screen.getByTestId('move-health'));
    expect(screen).toHavePathname('/health');
  });

  it('in a build without Apple Health, it stays on there', async () => {
    phoneHealth.state = 'none';
    put({ health_enabled: 'true' });
    await open();
    await choose(folderOf(old));
    expect(screen.getByText(/^Leave it on there\. This app can’t use it/)).toBeTruthy();
  });
});
