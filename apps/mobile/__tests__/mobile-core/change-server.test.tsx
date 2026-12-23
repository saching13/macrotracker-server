import {
  SessionProvider,
  createSync,
  useSession,
  type NextSession,
  type ServerChange,
  type SessionState,
} from '@macrotracker/mobile-core';
import { FakeHost, FakeNetwork, FakeServer } from '@macrotracker/mobile-core/test/fake-server';
import { act, render, waitFor } from '@testing-library/react-native';
import { TOY_SYNC, toyDb, toyDomain, type ToyTable } from '../../test/toy-domain';

/*
 * Signing in at another address while the current session goes on, and
 * switching to it: the same account keeps what's on the phone; another one
 * replaces it, all or nothing, whatever fails or whenever the app is killed.
 */

type Store = Map<string, string>;
let mockSecure: Store;
/** Makes a write to secure storage fail, or never return (the app was killed there). */
let mockOnWrite: ((key: string, value: string | null) => Promise<void> | void) | null;
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockSecure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    await mockOnWrite?.(k, v);
    mockSecure.set(k, v);
  },
  deleteItemAsync: async (k: string) => {
    await mockOnWrite?.(k, null);
    mockSecure.delete(k);
  },
}));
jest.mock('expo-device', () => ({ deviceName: 'Test phone', modelName: null }));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OLD = 'http://old:8080';
const NEW = 'http://new:8080';
const ME = 'me@example.com';
const YOU = 'you@example.com';
const NEVER = new Promise<void>(() => undefined);

let net: FakeNetwork<ToyTable>;
let home: FakeHost<ToyTable>;
let away: FakeHost<ToyTable>;
let db: Awaited<ReturnType<typeof toyDb>>;

const account = (host: FakeHost<ToyTable>, email: string, id: string, serverId: string) => {
  const data = new FakeServer<ToyTable>({ def: TOY_SYNC, now: Date.now, accountId: id, serverId });
  host.accounts.set(email, { id, password: 'pw', data });
  return data;
};
const note = (id: string) => ({ id, body: `note ${id}`, done: 0, tags: null });
const put = (data: FakeServer<ToyTable>, id: string) =>
  data.bootstrap({ schema_version: 5, rows: [{ table: 'notes', row: note(id) }] });

beforeEach(async () => {
  mockSecure = new Map();
  mockOnWrite = null;
  db = await toyDb();
  net = new FakeNetwork();
  home = new FakeHost('toy');
  away = new FakeHost('toy');
  account(home, ME, uuid(1), uuid(100));
  account(away, YOU, uuid(2), uuid(200));
  put(home.accounts.get(ME)!.data, 'mine');
  put(away.accounts.get(YOU)!.data, 'yours');
  net.at.set(OLD, home);
  net.at.set(NEW, away);
  global.fetch = net.fetch as typeof fetch;
});

interface App {
  session: SessionState;
  change: ServerChange | null;
  status: { phase: string; lastSyncedAt: string | null; pending: number };
  syncNow: () => void;
  write: (id: string) => Promise<void>;
  /** The notes on the phone, and whose they are. */
  notes: () => Promise<string[]>;
  kill: () => Promise<void>;
}

/** The app started, with whatever secure storage and the database hold now. */
async function launch(): Promise<App> {
  const sync = createSync({ open: () => Promise.resolve(db), domain: toyDomain });
  const app = {} as App;
  function Probe() {
    app.session = useSession();
    app.change = sync.useServerChange();
    app.status = sync.useSyncStatus();
    app.syncNow = sync.useSyncStatus().syncNow;
    const write = sync.useLocalWrite();
    const { store } = sync.useLocalData();
    app.write = (id) => write!([{ table: 'notes', op: 'upsert', row: note(id) }]);
    app.notes = async () => (await store!.rows('notes')).map((r) => String(r.id));
    return null;
  }
  const ui = await render(
    <SessionProvider storagePrefix="toy">
      <sync.SyncProvider>
        <Probe />
      </sync.SyncProvider>
    </SessionProvider>,
  );
  app.kill = async () => {
    mockOnWrite = null;
    await act(async () => ui.unmount());
  };
  await waitFor(() => expect(app.session.ready && app.change !== null).toBe(true));
  return app;
}

const settled = (app: App) =>
  waitFor(() => expect(app.status).toMatchObject({ phase: 'idle', lastSyncedAt: expect.any(String) }));

/** Signed in as ME at the old address and synced; `offline` edits can't reach the server any more. */
async function signedIn(offline: string[] = []): Promise<App> {
  const app = await launch();
  await act(async () => app.session.signIn(OLD, ME, 'pw'));
  await settled(app);
  expect(await app.notes()).toEqual(['mine']);
  if (offline.length > 0) net.at.delete(OLD);
  for (const id of offline) await act(async () => app.write(id));
  return app;
}
const openAt = async (app: App, url: string, email: string) => {
  let next!: NextSession;
  await act(async () => void (next = await app.session.openSession(url, { email, password: 'pw' })));
  return next;
};
const saved = () => JSON.stringify([...mockSecure].sort());
/** Everything as it was: the address, the session, and the rows with their unsynced changes. */
const expectUntouched = async (app: App, before: string, notes: string[]) => {
  expect(saved()).toBe(before);
  expect(app.session).toMatchObject({ serverUrl: OLD, userId: uuid(1), email: ME, signedIn: true });
  expect(await app.notes()).toEqual(notes);
};

describe('signing in elsewhere', () => {
  it('leaves the current session, its storage and its client as they are', async () => {
    const app = await signedIn();
    const before = saved();
    const { api } = app.session;
    const next = await openAt(app, NEW, YOU);
    expect(next).toMatchObject({ serverUrl: NEW, userId: uuid(2), email: YOU });
    expect(app.session.api).toBe(api);
    await expectUntouched(app, before, ['mine']);
    // The new session is only in memory until it's accepted.
    expect(saved()).not.toContain('access-' + away.live()[0]);
  });

  it('a wrong password throws and changes nothing', async () => {
    const app = await signedIn();
    const before = saved();
    await expect(app.session.openSession(NEW, { email: YOU, password: 'no' })).rejects.toMatchObject({
      status: 401,
      code: 'invalid_credentials',
    });
    await expectUntouched(app, before, ['mine']);
  });

  it('canceling signs the new session out on its server, and keeps the current one', async () => {
    const app = await signedIn();
    const before = saved();
    const next = await openAt(app, NEW, YOU);
    expect(away.live()).toHaveLength(1);
    await act(async () => next.cancel());
    await waitFor(() => expect(away.live()).toEqual([]));
    expect(home.live()).toHaveLength(1);
    await expect(next.accept()).rejects.toThrow();
    await expectUntouched(app, before, ['mine']);
  });

  it('opens an invitation’s account, and accepting it with nobody signed in signs in', async () => {
    away.links.set('invite-token-1', { type: 'invite', email: YOU });
    const app = await launch();
    let next!: NextSession;
    const link = { serverUrl: NEW, type: 'invite', token: 'invite-token-1' } as const;
    await act(
      async () => void (next = await app.session.openSession(NEW, { link, password: 'long enough' })),
    );
    await act(async () => next.accept());
    expect(app.session).toMatchObject({ serverUrl: NEW, email: YOU, userId: uuid(2), signedIn: true });
    await settled(app);
    expect(await app.notes()).toEqual(['yours']);
  });
});

describe('the same account at a new address', () => {
  /** The same server, moved. */
  const move = () => net.at.set(NEW, home);

  it('keeps the rows and the unsynced changes, and sends them there', async () => {
    const app = await signedIn(['offline']);
    move();
    const next = await openAt(app, NEW, ME);
    const found = await app.change!.look(next);
    expect(found).toMatchObject({ same: true, unsynced: 1 });
    await act(async () => app.change!.adopt(next, found));
    expect(app.session).toMatchObject({ serverUrl: NEW, userId: uuid(1), signedIn: true });
    expect(await app.notes()).toEqual(['mine', 'offline']);
    await waitFor(() => expect(app.status.pending).toBe(0));
    expect(Object.keys(home.accounts.get(ME)!.data.snapshot())).toEqual(['notes/mine', 'notes/offline']);
    // The old address is gone, so the old session is ended through the new one.
    await waitFor(() => expect(home.live()).toHaveLength(1));

    // And it's the same after a restart, also once the token was refreshed.
    await app.kill();
    const again = await launch();
    expect(again.session).toMatchObject({ serverUrl: NEW, userId: uuid(1), signedIn: true });
    expect(mockSecure.get('toy.server_url')).toBe(NEW);
  });

  it('a phone that never reached its server keeps its changes too', async () => {
    const app = await launch();
    await act(async () => app.session.signIn(OLD, ME, 'pw'));
    await app.kill();
    db = await toyDb();
    net.at.delete(OLD);
    const offline = await launch();
    await act(async () => offline.write('first'));
    move();
    const next = await openAt(offline, NEW, ME);
    expect(await offline.change!.look(next)).toMatchObject({ same: true, unsynced: 1 });
  });

  it('secure storage failing changes nothing, and trying again works', async () => {
    const app = await signedIn(['offline']);
    move();
    const before = saved();
    const next = await openAt(app, NEW, ME);
    const found = await app.change!.look(next);
    mockOnWrite = () => Promise.reject(new Error('Keychain'));
    await act(async () => expect(app.change!.adopt(next, found)).rejects.toThrow('Keychain'));
    mockOnWrite = null;
    await expectUntouched(app, before, ['mine', 'offline']);
    await act(async () => app.change!.adopt(next, found));
    expect(app.session.serverUrl).toBe(NEW);
  });

  it.each(['toy.session', 'toy.server_url'])(
    'killed while saving %s, it’s all old or all new',
    async (key) => {
      const app = await signedIn(['offline']);
      move();
      const next = await openAt(app, NEW, ME);
      const found = await app.change!.look(next);
      mockOnWrite = (k) => (k === key ? NEVER : undefined);
      void app.change!.adopt(next, found);
      await act(async () => new Promise((r) => setTimeout(r, 20)));
      await app.kill();

      const again = await launch();
      const url = key === 'toy.session' ? OLD : NEW;
      expect(again.session).toMatchObject({ serverUrl: url, userId: uuid(1), signedIn: true });
      expect(again.session.serverUrl).toBe(url);
      expect(await again.notes()).toEqual(['mine', 'offline']);
      // A token only ever goes to the server that gave it.
      const token = (JSON.parse(mockSecure.get('toy.session')!) as { accessToken: string }).accessToken;
      expect(net.seen.filter((r) => r.auth === `Bearer ${token}`).every((r) => r.origin === url)).toBe(true);
      expect(mockSecure.get('toy.server_url')).toBe(url);
    },
  );
});

describe('another account', () => {
  it('says so with the unsynced changes, and replaces nothing until adopted', async () => {
    const app = await signedIn(['a', 'b']);
    const before = saved();
    const next = await openAt(app, NEW, YOU);
    expect(await app.change!.look(next)).toMatchObject({ same: false, unsynced: 2 });
    await expectUntouched(app, before, ['a', 'b', 'mine']);
    await act(async () => next.cancel());
    await expectUntouched(app, before, ['a', 'b', 'mine']);
  });

  it('adopted, it replaces the rows, and nothing of the old account reaches the new one', async () => {
    const app = await signedIn(['offline']);
    net.at.set(OLD, home);
    const next = await openAt(app, NEW, YOU);
    const found = await app.change!.look(next);
    await act(async () => app.change!.adopt(next, found));
    expect(app.session).toMatchObject({ serverUrl: NEW, userId: uuid(2), email: YOU, signedIn: true });
    await settled(app);
    expect(await app.notes()).toEqual(['yours']);
    expect(Object.keys(away.accounts.get(YOU)!.data.snapshot())).toEqual(['notes/yours']);
    await waitFor(() => expect(home.live()).toEqual([]));
    expect([...mockSecure.keys()].sort()).toEqual(['toy.server_url', 'toy.session']);
    await app.kill();
    expect((await launch()).session).toMatchObject({ serverUrl: NEW, userId: uuid(2) });
  });

  it('the same person on a different server isn’t the same account', async () => {
    account(away, ME, uuid(1), uuid(200));
    const app = await signedIn();
    expect(await app.change!.look(await openAt(app, NEW, ME))).toMatchObject({ same: false });
  });

  it('asks again when more changes are waiting than were mentioned', async () => {
    const app = await signedIn(['a']);
    const next = await openAt(app, NEW, YOU);
    const found = await app.change!.look(next);
    await act(async () => app.write('b'));
    const before = saved();
    await act(async () => expect(app.change!.adopt(next, found)).rejects.toThrow(/changed/));
    await expectUntouched(app, before, ['a', 'b', 'mine']);
  });

  it.each(['secure storage', 'the database'])(
    '%s failing changes nothing, and sync goes on',
    async (what) => {
      const app = await signedIn(['offline']);
      const before = saved();
      const next = await openAt(app, NEW, YOU);
      const found = await app.change!.look(next);
      if (what === 'the database') {
        jest.spyOn(db, 'transaction').mockImplementationOnce(() => {
          throw new Error('The disk is full');
        });
      } else mockOnWrite = () => Promise.reject(new Error('Keychain'));
      await act(async () => expect(app.change!.adopt(next, found)).rejects.toThrow());
      mockOnWrite = null;
      await expectUntouched(app, before, ['mine', 'offline']);
      net.at.set(OLD, home);
      await act(async () => app.write('later'));
      await waitFor(() => expect(home.accounts.get(ME)!.data.snapshot()).toHaveProperty('notes/later'), {
        timeout: 8000,
      });
    },
  );

  it('an answer the old session was waiting for doesn’t land in the new account’s data', async () => {
    const app = await signedIn();
    put(home.accounts.get(ME)!.data, 'late');
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    net.before = (r) => (r.origin === OLD && r.path.endsWith('/pull') ? held : undefined);
    await act(async () => app.syncNow());
    await waitFor(() => expect(net.seen.at(-1)!.path).toMatch(/pull$/));
    const next = await openAt(app, NEW, YOU);
    const found = await app.change!.look(next);
    // It arrives right after the rows were replaced, before the screens have caught up.
    mockOnWrite = async (k) => {
      if (k !== 'toy.session') return;
      release();
      await new Promise((r) => setTimeout(r, 20));
    };
    await act(async () => app.change!.adopt(next, found));
    await settled(app);
    expect(await app.notes()).toEqual(['yours']);
  });

  it('killed before the rows are replaced, everything is as it was', async () => {
    const app = await signedIn(['offline']);
    const before = saved();
    const next = await openAt(app, NEW, YOU);
    const found = await app.change!.look(next);
    // The new session is saved, then the app dies before the database is touched.
    jest.spyOn(db, 'transaction').mockImplementationOnce(() => {
      mockOnWrite = () => NEVER;
      throw new Error('killed');
    });
    void app.change!.adopt(next, found);
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(mockSecure.has('toy.next')).toBe(true);
    await app.kill();

    const again = await launch();
    await waitFor(() => expect(mockSecure.has('toy.next')).toBe(false));
    await expectUntouched(again, before, ['mine', 'offline']);
    await waitFor(() => expect(away.live()).toEqual([])); // given up, so signed out there
  });

  it.each(['toy.session', 'toy.next', 'toy.server_url'])(
    'killed after the rows are replaced, while saving %s, the next start finishes it',
    async (key) => {
      const app = await signedIn(['offline']);
      const next = await openAt(app, NEW, YOU);
      const found = await app.change!.look(next);
      mockOnWrite = (k, v) => (k === key && !(k === 'toy.next' && v !== null) ? NEVER : undefined);
      void app.change!.adopt(next, found);
      await act(async () => new Promise((r) => setTimeout(r, 20)));
      await app.kill();

      const again = await launch();
      await waitFor(() => expect(again.session).toMatchObject({ serverUrl: NEW, userId: uuid(2) }));
      await settled(again);
      expect(await again.notes()).toEqual(['yours']);
      expect([...mockSecure.keys()].sort()).toEqual(['toy.server_url', 'toy.session']);
    },
  );
});

it('a refresh answered during the change can’t put the old session back', async () => {
  const app = await signedIn();
  await app.kill();
  const s = JSON.parse(mockSecure.get('toy.session')!) as object;
  mockSecure.set('toy.session', JSON.stringify({ ...s, expiresAt: 0 }));
  let answer!: () => void;
  const held = new Promise<void>((r) => (answer = r));
  net.before = (r) => (r.path === '/v1/auth/refresh' && r.origin === OLD ? held : undefined);
  const again = await launch(); // its first sync waits for the refresh
  net.at.set(NEW, home);
  const next = await openAt(again, NEW, ME);
  await act(async () => again.change!.adopt(next, await again.change!.look(next)));
  await act(async () => {
    answer();
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(again.session.serverUrl).toBe(NEW);
  expect(JSON.parse(mockSecure.get('toy.session')!)).toMatchObject({ serverUrl: NEW });
});

it('a server this app can’t sync with is refused before anything changes', async () => {
  away.accounts.get(YOU)!.data.schema = { min: 8, max: 9 };
  const app = await signedIn();
  const next = await openAt(app, NEW, YOU);
  await expect(app.change!.look(next)).rejects.toMatchObject({ code: 'app_update_required' });
  away.tooOld = true;
  await expect(app.change!.look(next)).rejects.toMatchObject({ status: 404 });
});
