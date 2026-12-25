import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { SyncHttpError } from '@macrotracker/mobile-core/sync';
import { FakeServer } from '@macrotracker/mobile-core/test/fake-server';
import { MACRO_SYNC, type SyncTable } from '@macrotracker/shared';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, Alert, Dimensions, Platform } from 'react-native';
import * as app from '../../test/app';
import { doubleTap } from '../../test/kit';
import * as files from '../../test/phone-files';
import { sampleRow } from '../../test/rows';

/*
 * Settings › Backups as a person uses it: the real route, providers, database,
 * files and sync engine, against a fake server.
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

/** The file the picker hands over; null is Cancel. */
let mockPicked: { name: string; bytes: Uint8Array } | null = null;
let mockPicks = 0;
jest.mock('../../src/files/pick', () => ({
  ...jest.requireActual<object>('../../src/files/pick'),
  pickFile: async () => {
    mockPicks++;
    return mockPicked;
  },
}));
const mockShared: { name: string; bytes: Buffer<ArrayBuffer>; options: object }[] = [];
let mockCanShare = true;
jest.mock('expo-sharing', () => ({
  isAvailableAsync: async () => mockCanShare,
  shareAsync: async (uri: string, options: object) => {
    const path = decodeURIComponent(uri.replace('file://', ''));
    mockShared.push({
      name: path.split('/').at(-1)!,
      bytes: jest
        .requireActual<{ readFileSync: (p: string) => Buffer<ArrayBuffer> }>('node:fs')
        .readFileSync(path),
      options,
    });
  },
}));

const { phone } = files;
const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(__dirname, '../../../../fixtures/switch', name)));
const OLD = 'old-app.json.gz';
const NOT_SHOWN = /macrotracker_|secret|correct horse/i;

let server: FakeServer<SyncTable>;
let offline = false;
/** While true, the server doesn't answer. */
let hang = false;
const serve = async (input: RequestInfo | URL): Promise<Response> => {
  if (hang) await new Promise(() => undefined);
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
const account = (table: SyncTable, row: Record<string, unknown>) =>
  server.bootstrap({ schema_version: 11, rows: [{ table, row }] } as never);
const inAccount = (table: SyncTable) =>
  Object.keys(server.snapshot()).filter((k) => k.startsWith(`${table}/`)).length;

const settle = (ms = 400) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
/** Until the page isn't busy anymore: files and requests take turns that fake time doesn't count. */
const finished = async () => {
  await settle();
  const busy = () =>
    screen.queryByTestId('backups-working') !== null || screen.queryByLabelText(/Sending it to/) !== null;
  for (let i = 0; i < 60 && !hang && busy(); i++) await settle(100);
};
const open = async () => {
  await renderRouter('./app', { initialUrl: '/backups' });
  await settle();
};
const tap = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await finished();
};
const importing = async (name: string, bytes: Uint8Array = fixture(name)) => {
  mockPicked = { name, bytes };
  await tap('backups-import');
};
/** What the alert's button does, by its words. */
let alerts: jest.SpyInstance<void, Parameters<typeof Alert.alert>>;
const answer = async (text: string) => {
  const buttons = alerts.mock.calls.at(-1)![2]!;
  await act(async () => buttons.find((b) => b.text === text)!.onPress!());
  await finished();
};
const copies = () => {
  const dir = join(phone.documents, 'undo-import');
  return existsSync(dir) ? readdirSync(dir) : [];
};
const outgoing = () =>
  existsSync(join(phone.cache, 'backups')) ? readdirSync(join(phone.cache, 'backups')) : [];
const problem = () => screen.getByTestId('backups-problem');

let warn: jest.SpyInstance;
beforeEach(async () => {
  server = new FakeServer<SyncTable>({ def: MACRO_SYNC, now: Date.now, accountId: app.ACCOUNT });
  offline = hang = false;
  mockPicked = null;
  mockPicks = 0;
  mockShared.length = 0;
  mockCanShare = true;
  phone.onWrite = (_n, content) => content;
  rmSync(join(phone.documents, 'undo-import'), { recursive: true, force: true });
  global.fetch = jest.fn(serve) as typeof fetch;
  app.startSignedIn(true);
  alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  const db = await app.openDb();
  for (const { name } of db.all<{ name: string }>(
    `select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '%migrations%'`,
  )) {
    db.run(`delete from ${name}`);
  }
});
afterEach(() => {
  for (const call of warn.mock.calls) expect(call.join(' ')).not.toMatch(NOT_SHOWN);
  jest.restoreAllMocks();
});

it('imports a file from the old app everywhere, and goes back', async () => {
  account('weight_entries', sampleRow('weight_entries', { id: 'mine' }));
  await open();
  expect(screen.getByText(/makes its own backups.*Progress photos aren’t in it/)).toBeTruthy();
  expect(screen.queryByTestId('backups-undo')).toBeNull();

  await importing(OLD);
  expect(screen.getByLabelText(/^File From: Jan (29|30), 2026/)).toBeTruthy();
  expect(screen.getByLabelText('Weights, 20 in the file, 1 in your account')).toBeTruthy();
  expect(screen.getByLabelText('Diary Entries, 62 in the file, 0 in your account')).toBeTruthy();
  expect(screen.getByText('1 item deleted')).toBeTruthy();
  expect(screen.getByText(/Nothing that’s in your account now is in this file/)).toBeTruthy();
  expect(inAccount('log_entries')).toBe(0);

  await tap('backups-replace');
  expect(alerts.mock.calls[0]!.slice(0, 2)).toEqual([
    'Replace Everything?',
    expect.stringMatching(/on the web, in the old app and on every phone\. Fitness and progress photos stay/),
  ]);
  await answer('Cancel');
  expect(inAccount('log_entries')).toBe(0);
  expect(copies()).toEqual([]);

  await tap('backups-replace');
  await answer('Replace Everything');
  expect(
    screen.getByLabelText(/^Your account now has what’s in the file\. It’s on your server too/),
  ).toBeTruthy();
  expect([inAccount('log_entries'), inAccount('weight_entries')]).toEqual([62, 20]);

  await fireEvent.press(screen.getByLabelText('Done'));
  expect(screen.getByLabelText(/^Undo Last Import, Goes back to \w+ \d+, \d{4}, /)).toBeTruthy();
  await tap('backups-undo');
  expect(screen.getByLabelText('Weights, 1 in the file, 20 in your account')).toBeTruthy();
  await tap('backups-replace');
  await answer('Replace Everything');
  expect([inAccount('log_entries'), inAccount('weight_entries')]).toEqual([0, 1]);
  expect(copies()).toHaveLength(1);
});

it('the same file again: there’s nothing to replace', async () => {
  await open();
  await importing(OLD);
  await tap('backups-replace');
  await answer('Replace Everything');
  await fireEvent.press(screen.getByLabelText('Done'));
  await importing(OLD);
  expect(screen.getByText(/already has exactly what’s in this file/)).toBeTruthy();
  expect(screen.queryByTestId('backups-replace')).toBeNull();
});

it('a change on the web before the confirmation stops it and shows the new figures', async () => {
  await open();
  await importing(OLD);
  account('weight_entries', sampleRow('weight_entries', { id: 'web' }));
  await tap('backups-replace');
  await answer('Replace Everything');
  expect(screen.getByLabelText(/^Your Account Changed, Nothing was replaced/)).toBeTruthy();
  expect(screen.getByLabelText('Weights, 20 in the file, 1 in your account')).toBeTruthy();
  expect(inAccount('log_entries')).toBe(0);
  await tap('backups-replace');
  await answer('Replace Everything');
  expect(screen.queryByTestId('backups-changed')).toBeNull();
  expect(inAccount('weight_entries')).toBe(20);
});

it('double taps do one thing', async () => {
  await open();
  mockPicked = { name: OLD, bytes: fixture(OLD) };
  await act(async () => doubleTap(screen.getByTestId('backups-import')));
  await finished();
  expect(mockPicks).toBe(1);
  await act(async () => doubleTap(screen.getByTestId('backups-replace')));
  expect(alerts).toHaveBeenCalledTimes(1);
});

describe('a file with a password', () => {
  const LOCKED = 'old-app.json.gz.enc';
  it('asks for it, again when it’s wrong, and never keeps it', async () => {
    await open();
    await importing(LOCKED);
    const field = () => screen.getByTestId('backups-open-password');
    expect(field().props).toMatchObject({ secureTextEntry: true, textContentType: 'oneTimeCode' });
    await fireEvent.changeText(field(), 'not it');
    await tap('backups-open');
    expect(screen.getByText(/^That password doesn’t open this file/)).toBeTruthy();
    expect(field().props.value).toBe('');
    await fireEvent.changeText(field(), 'correct horse 42 é');
    await tap('backups-open');
    expect(screen.getByLabelText('Diary Entries, 62 in the file, 0 in your account')).toBeTruthy();
    const db = await app.openDb();
    expect(JSON.stringify(db.all('select * from prefs'))).not.toMatch(NOT_SHOWN);
  });

  it('Cancel goes back, and the file isn’t kept', async () => {
    await open();
    await importing(LOCKED);
    await fireEvent.press(screen.getByLabelText('Cancel'));
    expect(screen.getByTestId('backups-import')).toBeTruthy();
    expect(screen.queryByTestId('backups-problem')).toBeNull();
  });
});

describe('says what’s wrong, and changes nothing', () => {
  const text = () => gunzipSync(fixture(OLD)).toString();
  const version = (n: number) =>
    new Uint8Array(gzipSync(text().replace(/"schema_version":\s*11/, `"schema_version":${n}`)));
  it.each([
    ['a photo renamed', () => new Uint8Array([0xff, 0xd8, 1, 2]), /This Isn’t a Backup/],
    ['cut short', () => fixture(OLD).slice(0, 3000), /This File Is Damaged/],
    ['schema 10', () => version(10), /from an older version of the old app\. Update it, and export again/],
    ['schema 12', () => version(12), /Update this app/],
  ] as [string, () => Uint8Array, RegExp][])('%s', async (_what, bytes, says) => {
    account('weight_entries', sampleRow('weight_entries', { id: 'mine' }));
    await open();
    const { rev } = server;
    await importing('macrotracker_x.json.gz', bytes());
    expect(problem()).toHaveTextContent(says);
    expect(screen.getByTestId('backups-import')).toBeTruthy();
    expect(server.rev).toBe(rev);
    expect(copies()).toEqual([]);
  });

  it('offline', async () => {
    await open();
    offline = true;
    await importing(OLD);
    expect(problem()).toHaveTextContent(/Your Account Couldn’t Be Reached.*Nothing was replaced/);
  });

  it('offline once it was looked at: the figures stay, to try again', async () => {
    await open();
    await importing(OLD);
    offline = true;
    await tap('backups-replace');
    await answer('Replace Everything');
    expect(problem()).toHaveTextContent(/Couldn’t Be Reached/);
    expect(copies()).toEqual([]);
    offline = false;
    await tap('backups-replace');
    await answer('Replace Everything');
    expect(inAccount('log_entries')).toBe(62);
  });

  it('no room for the copy of the account', async () => {
    await open();
    await importing(OLD);
    phone.onWrite = () => {
      throw new Error('no space: macrotracker_secret');
    };
    await tap('backups-replace');
    await answer('Replace Everything');
    expect(problem()).toHaveTextContent(/Nothing Was Replaced.*Make some room/);
    expect(inAccount('log_entries')).toBe(0);
  });
});

it('replaced, but the server can’t be reached right after: says it’s only here yet', async () => {
  await open();
  await importing(OLD);
  const real = server.push.bind(server);
  jest.spyOn(server, 'push').mockImplementation(() => {
    offline = true;
    throw new SyncHttpError(503, 'down', 'down');
  });
  await tap('backups-replace');
  await answer('Replace Everything');
  expect(screen.getByLabelText(/hasn’t all reached your server yet/)).toBeTruthy();
  offline = false;
  jest.mocked(server.push).mockImplementation(real);
  await settle(120_000);
  expect(inAccount('log_entries')).toBe(62);
});

it('Cancel while it syncs ends it, and another import can start', async () => {
  await open();
  hang = true;
  await importing(OLD);
  expect(screen.getByTestId('backups-working')).toHaveTextContent('Syncing your account…');
  await tap('backups-cancel');
  expect(screen.getByTestId('backups-import')).toBeTruthy();
  await tap('backups-import');
  expect(mockPicks).toBe(2);
  expect(screen.getByTestId('backups-working')).toBeTruthy();
});

describe('exporting', () => {
  it('shares a file with everything, then deletes it', async () => {
    account('weight_entries', sampleRow('weight_entries', { id: 'mine' }));
    await open();
    await act(async () => doubleTap(screen.getByTestId('backups-export')));
    await finished();
    expect(mockShared).toHaveLength(1);
    const [{ name, bytes, options }] = mockShared as [(typeof mockShared)[0]];
    expect(name).toMatch(/^macrotracker_backup_\d{8}_\d{6}\.json\.gz$/);
    expect(options).toMatchObject({ mimeType: 'application/gzip' });
    const { tables } = JSON.parse(gunzipSync(bytes).toString()) as {
      tables: Record<string, { id: string }[]>;
    };
    expect(tables.weight_entries!.map((w) => w.id)).toEqual(['mine']);
    expect(tables.foods!.map((f) => f.id)).toEqual(['u1', 'u2']);
    expect(outgoing()).toEqual([]);
    expect(screen.queryByTestId('backups-problem')).toBeNull();
  });

  it('with a password typed twice; what it makes opens with it', async () => {
    await open();
    await fireEvent(screen.getByRole('switch', { name: 'Use a Password' }), 'valueChange', true);
    expect(screen.getByText(/password can’t be recovered/)).toBeTruthy();
    const type = async (a: string, b: string) => {
      await fireEvent.changeText(screen.getByTestId('backups-password'), a);
      await fireEvent.changeText(screen.getByTestId('backups-confirm'), b);
      await tap('backups-export');
    };
    await type('secret', 'secret');
    expect(screen.getByText('Use at least 8 characters.')).toBeTruthy();
    await type('secret é 1', 'secret e 1');
    expect(screen.getByText('The passwords don’t match.')).toBeTruthy();
    expect(mockShared).toEqual([]);
    await type('secret é 1', 'secret é 1');
    expect(mockShared[0]!.name).toMatch(/\.json\.gz\.enc$/);
    expect(screen.queryByTestId('backups-password')).toBeNull(); // typed anew each time

    await importing('x.enc', new Uint8Array(mockShared[0]!.bytes));
    await fireEvent.changeText(screen.getByTestId('backups-open-password'), 'secret é 1');
    await tap('backups-open');
    expect(screen.getByText(/already has exactly what’s in this file/)).toBeTruthy();
  });

  it('on Android the file stays a minute, for the app chosen to read it', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await open();
    await tap('backups-export');
    expect(outgoing()).toHaveLength(1);
    await settle(60_000);
    expect(outgoing()).toEqual([]);
  });

  it('says when it can’t be shared', async () => {
    await open();
    mockCanShare = false;
    await tap('backups-export');
    expect(problem()).toHaveTextContent(/Sharing Isn’t Available/);
    expect(outgoing()).toEqual([]);
  });

  it('says what hasn’t synced, and that it’s in the file', async () => {
    await open();
    offline = true;
    const db = await app.openDb();
    db.run(
      `insert into sync_outbox (change_id, tbl, row_id, op, changed_at) values ('c', 'weight_entries', 'w', 'delete', '2026-12-01T00:00:00.000Z')`,
    );
    await screen.unmount();
    await open();
    expect(screen.getByText(/1 change on this phone hasn’t synced yet\. The file has it\./)).toBeTruthy();
  });

  it('waits for the built-in foods', async () => {
    const go = app.holdFoods();
    await open();
    expect(screen.getByText(/built-in foods are still being copied/)).toBeTruthy();
    expect(screen.getByTestId('backups-export')).toBeDisabled();
    go();
    await settle();
    expect(screen.getByTestId('backups-export')).toBeEnabled();
  });
});

it('before the first full sync neither is offered', async () => {
  offline = true;
  await open();
  expect(screen.getByText(/still syncing to this phone/)).toBeTruthy();
  expect(screen.getByTestId('backups-export')).toBeDisabled();
  expect(screen.getByTestId('backups-import')).toBeDisabled();
});

it('signing in as someone else takes the saved copy with the data', async () => {
  await open();
  await importing(OLD);
  await tap('backups-replace');
  await answer('Replace Everything');
  expect(copies()).toHaveLength(1);
  writeFileSync(join(phone.documents, 'undo-import', 'left.json'), '{}');
  await screen.unmount();
  const YOU = '00000000-0000-4000-8000-000000000002';
  server = new FakeServer<SyncTable>({ def: MACRO_SYNC, now: Date.now, accountId: YOU });
  app.startSignedIn(true, YOU);
  await open();
  expect(copies()).toEqual([]);
  expect(screen.queryByTestId('backups-undo')).toBeNull();
});

it('at the largest text, the figures and fields still have their labels', async () => {
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 3 } });
  await open();
  await importing(OLD);
  expect(screen.getByLabelText('Weights, 20 in the file, 0 in your account')).toBeTruthy();
  expect(screen.getByLabelText('Replace Everything')).toBeTruthy();
});
