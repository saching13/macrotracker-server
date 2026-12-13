import { act, render } from '@testing-library/react-native';
import { SessionProvider, useSession, type SessionState } from '../src/session';

/*
 * A client belongs to one sign-in: once that session ends, anything still
 * holding it (a sync run) sends no token, never the next account's.
 */

jest.mock('expo-secure-store', () => {
  const m = new Map<string, string>();
  return {
    getItemAsync: async (k: string) => m.get(k) ?? null,
    setItemAsync: async (k: string, v: string) => void m.set(k, v),
    deleteItemAsync: async (k: string) => void m.delete(k),
  };
});
jest.mock('expo-device', () => ({ deviceName: 'Test phone', modelName: null }));

const user = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const sessionFor = (n: number) => ({
  access_token: `token-${n}`,
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: `refresh-${n}`,
  device_id: '00000000-0000-4000-8000-0000000000dd',
  user: { id: user(n), email: `u${n}@example.com`, role: 'user', display_name: null },
});

describe('SessionProvider', () => {
  const auth: (string | null)[] = [];
  beforeEach(() => {
    auth.length = 0;
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const req = input as Request;
      if (req.url.endsWith('/v1/auth/login')) {
        const body = (await req.json()) as { email: string };
        const n = Number(body.email.slice(1, 2));
        return new Response(JSON.stringify(sessionFor(n)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (req.url.endsWith('/v1/auth/logout')) return new Response(null, { status: 204 });
      auth.push(req.headers.get('authorization'));
      return new Response(JSON.stringify({ error: { code: 'x', message: 'x', request_id: 'r' } }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
  });

  it('an old session’s client never carries the next account’s token', async () => {
    let s!: SessionState;
    function Probe() {
      s = useSession();
      return null;
    }
    await render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await act(async () => s.signIn('http://h', 'u1@example.com', 'pw'));
    expect(s.userId).toBe(user(1));
    const first = s.api!;
    await first.GET('/fitness/v1/sync/status');
    expect(auth).toEqual(['Bearer token-1']);

    await act(async () => s.signOut());
    await act(async () => s.signIn('http://h', 'u2@example.com', 'pw'));
    expect(s.userId).toBe(user(2));
    expect(s.api).not.toBe(first);
    await first.GET('/fitness/v1/sync/status');
    await s.api!.GET('/fitness/v1/sync/status');
    expect(auth).toEqual(['Bearer token-1', null, 'Bearer token-2']);
  });
});
