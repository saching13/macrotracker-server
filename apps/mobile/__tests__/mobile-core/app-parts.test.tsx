import {
  SessionProvider,
  SignInForm,
  SyncSections,
  createSync,
  useSession,
  type SessionState,
} from '@macrotracker/mobile-core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { SessionProvider as FitnessSession } from '../../src/session';
import { toyDb, toyDomain } from '../../test/toy-domain';

/* What each app passes to packages/mobile-core: names, storage keys, its database and domain. */

const mockSecure = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockSecure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockSecure.set(k, v),
  deleteItemAsync: async (k: string) => void mockSecure.delete(k),
}));
jest.mock('expo-device', () => ({ deviceName: 'Test phone', modelName: null }));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));

const ACCOUNT = '00000000-0000-4000-8000-000000000001';
const saved = {
  accessToken: 'saved-token',
  refreshToken: 'saved-refresh',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  email: 'me@example.com',
  userId: ACCOUNT,
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

let requests: { url: string; auth: string | null; body: Record<string, unknown> | null }[];
beforeEach(() => {
  mockSecure.clear();
  requests = [];
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const req = input as Request;
    const body = req.method === 'POST' ? ((await req.json()) as Record<string, unknown>) : null;
    requests.push({ url: req.url, auth: req.headers.get('authorization'), body });
    const now = new Date().toISOString();
    if (req.url.endsWith('/v1/auth/login')) {
      return json({
        access_token: 'new-token',
        refresh_token: 'new-refresh',
        expires_at: saved.expiresAt,
        user: { id: ACCOUNT, email: 'me@example.com' },
      });
    }
    if (req.url.endsWith('/sync/status')) {
      const schema = { min: 3, max: 7 };
      return json({ account_id: ACCOUNT, server_id: ACCOUNT, rev: 0, empty: true, schema, server_now: now });
    }
    if (req.url.endsWith('/sync/push')) {
      const changes = body!.changes as { change_id: string }[];
      const results = changes.map((c) => ({ change_id: c.change_id, result: 'applied', duplicate: false }));
      return json({ results, rev: 0, server_now: now });
    }
    return json({ changes: [], next: 0, has_more: false, server_now: now });
  }) as typeof fetch;
});

let session: SessionState;
function Probe() {
  session = useSession();
  return null;
}

describe('the session’s storage', () => {
  it('the fitness app still finds the session an installed phone saved', async () => {
    mockSecure.set('mt.server_url', 'http://h');
    mockSecure.set('mt.session', JSON.stringify(saved));
    await render(
      <FitnessSession>
        <Probe />
      </FitnessSession>,
    );
    await waitFor(() => expect(session.ready).toBe(true));
    expect(session).toMatchObject({ signedIn: true, serverUrl: 'http://h', userId: ACCOUNT });
    await act(async () => session.signOut());
    expect([...mockSecure.keys()]).toEqual(['mt.server_url']);
  });

  it('another app keeps its own keys and names its device', async () => {
    mockSecure.set('mt.session', JSON.stringify(saved));
    const label = (phone: string) => `${phone} (Toy)`;
    await render(
      <SessionProvider storagePrefix="toy" deviceLabel={label}>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(session.ready).toBe(true));
    expect(session.signedIn).toBe(false);
    await act(async () => session.signIn('http://h', 'me@example.com', 'pw'));
    expect([...mockSecure.keys()].sort()).toEqual(['mt.session', 'toy.server_url', 'toy.session']);
    expect(requests[0]!.body).toMatchObject({ device: { name: 'Test phone (Toy)' } });
  });
});

it('createSync syncs the app’s own domain and database', async () => {
  mockSecure.set('toy.server_url', 'http://h');
  mockSecure.set('toy.session', JSON.stringify(saved));
  const open = jest.fn(toyDb);
  const sync = createSync({ open, domain: toyDomain });
  let write: ReturnType<typeof sync.useLocalWrite> = null;
  let status!: ReturnType<typeof sync.useSyncStatus>;
  let data!: ReturnType<typeof sync.useLocalData>;
  function SyncProbe() {
    write = sync.useLocalWrite();
    status = sync.useSyncStatus();
    data = sync.useLocalData();
    return null;
  }
  const app = await render(
    <SessionProvider storagePrefix="toy">
      <sync.SyncProvider>
        <SyncProbe />
      </sync.SyncProvider>
    </SessionProvider>,
  );
  await waitFor(() => expect(status.lastSyncedAt).not.toBeNull());
  await act(async () => write!([{ table: 'a_prefs', op: 'upsert', row: { key: 'theme', value: '1' } }]));
  expect(await data.store!.rows('a_prefs')).toEqual([{ key: 'theme', value: '1' }]);
  await act(async () => status.syncNow());
  await waitFor(() => expect(requests.some((r) => r.url.endsWith('/push'))).toBe(true));
  await waitFor(() => expect(status).toMatchObject({ phase: 'idle', pending: 0 }));

  expect(requests.every((r) => r.url.startsWith('http://h/toy/v1/sync/'))).toBe(true);
  expect(requests.every((r) => r.auth === 'Bearer saved-token')).toBe(true);
  expect(requests.find((r) => r.url.endsWith('/push'))!.body).toMatchObject({
    schema_version: 5,
    changes: [{ table: 'a_prefs', id: 'theme', op: 'insert', row: { key: 'theme', value: '1' } }],
  });
  // Local data written while signed in belongs to the account.
  expect((await data.store!.meta()).accountId).toBe(ACCOUNT);
  await act(async () => app.unmount());
  expect(open).toHaveBeenCalledTimes(1);
});

it('the sign-in form names the app’s server', async () => {
  await render(<SignInForm appName="Toy" onSubmit={async () => undefined} />);
  expect(screen.getByText(/^Your Toy server\./)).toBeTruthy();
});

it('a reset says what it deletes, in the app’s words', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const s = {
    phase: 'blocked' as const,
    lastSyncedAt: null,
    pending: 1,
    rejected: 0,
    error: { code: 'account_mismatch', message: 'x' },
    retryAt: null,
    available: true,
    dbError: null,
    syncNow: jest.fn(),
    resetLocal: jest.fn(async () => undefined),
  };
  await render(<SyncSections s={s} data="toy data" />);
  await fireEvent.press(screen.getByRole('button', { name: 'Reset This Phone’s Sync Data' }));
  expect(alert.mock.calls[0]![1]).toBe(
    'This deletes the toy data on this phone, including 1 unsynced change from the other account, then syncs this account.',
  );
  alert.mockRestore();
});
