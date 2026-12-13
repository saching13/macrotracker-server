import { type ApiClient, ApiError, type Session, createApiClient, unwrap } from '@macrotracker/api-client';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';

/*
 * The signed-in session. The server URL and tokens live in the platform's
 * secure storage (Keychain / Keystore), never in plain app storage. The
 * access token is short-lived; the refresh token (sent in the body, as apps
 * do) gets a new one a minute before it expires.
 */

const KEY_SERVER = 'mt.server_url';
const KEY_SESSION = 'mt.session';

interface Stored {
  accessToken: string;
  refreshToken: string;
  /** Unix seconds. */
  expiresAt: number;
  email: string;
}

export interface SessionState {
  /** False until secure storage has been read. */
  ready: boolean;
  serverUrl: string | null;
  email: string | null;
  signedIn: boolean;
  api: ApiClient | null;
  signIn: (serverUrl: string, email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

export function useSession(): SessionState {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}

function stored(s: Session, email: string, previousRefreshToken = ''): Stored {
  return {
    accessToken: s.access_token,
    refreshToken: s.refresh_token ?? previousRefreshToken,
    expiresAt: s.expires_at,
    email,
  };
}

async function save(s: Stored | null): Promise<void> {
  if (s) await SecureStore.setItemAsync(KEY_SESSION, JSON.stringify(s));
  else await SecureStore.deleteItemAsync(KEY_SESSION);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [session, setSession] = useState<Stored | null>(null);
  // The latest session for the client's token callback (it outlives renders).
  const current = useRef<Stored | null>(null);
  const refreshing = useRef<Promise<string | null> | null>(null);

  const apply = useCallback(async (s: Stored | null) => {
    current.current = s;
    setSession(s);
    await save(s);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [url, raw] = await Promise.all([
          SecureStore.getItemAsync(KEY_SERVER),
          SecureStore.getItemAsync(KEY_SESSION),
        ]);
        setServerUrl(url);
        const s = raw ? (JSON.parse(raw) as Stored) : null;
        current.current = s;
        setSession(s);
      } finally {
        setReady(true);
      }
    })();
  }, []);

  const api = useMemo(() => {
    if (!serverUrl) return null;
    // A client without a token, for the refresh call itself.
    const anon = createApiClient({ baseUrl: serverUrl, getAccessToken: () => null });
    const refresh = (s: Stored): Promise<string | null> =>
      (refreshing.current ??= (async () => {
        try {
          // TODO(M0): once the auth move to /v1/auth merges on main, regenerate
          // the client (make gen-openapi) and re-check these paths.
          const next = await unwrap(
            anon.POST('/v1/auth/refresh', { body: { refresh_token: s.refreshToken } }),
          );
          const n = stored(next, s.email, s.refreshToken);
          await apply(n);
          return n.accessToken;
        } catch (e) {
          // A rejected refresh token means signed out; a network error keeps the session.
          if (e instanceof ApiError && e.status === 401) await apply(null);
          return null;
        } finally {
          refreshing.current = null;
        }
      })());
    return createApiClient({
      baseUrl: serverUrl,
      getAccessToken: async () => {
        const s = current.current;
        if (!s) return null;
        if (Date.now() / 1000 < s.expiresAt - 60) return s.accessToken;
        return refresh(s);
      },
      // Revoked or expired early: refresh now (reads are retried once).
      onUnauthorized: async () => {
        const s = current.current;
        return s ? refresh(s) : null;
      },
    });
  }, [serverUrl, apply]);

  const signIn = useCallback(
    async (url: string, email: string, password: string) => {
      const client = createApiClient({ baseUrl: url, getAccessToken: () => null });
      const s = await unwrap(
        client.POST('/v1/auth/login', {
          body: {
            email,
            password,
            client: 'app',
            device: {
              name: (Device.deviceName ?? Device.modelName ?? 'Phone').slice(0, 80),
              platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'other',
            },
          },
        }),
      );
      await SecureStore.setItemAsync(KEY_SERVER, url);
      setServerUrl(url);
      await apply(stored(s, email));
    },
    [apply],
  );

  const signOut = useCallback(async () => {
    // Best effort: revoke this device on the server, then forget the tokens.
    await api?.POST('/v1/auth/logout').catch(() => undefined);
    await apply(null);
  }, [api, apply]);

  const value = useMemo<SessionState>(
    () => ({
      ready,
      serverUrl,
      email: session?.email ?? null,
      signedIn: session !== null,
      api,
      signIn,
      signOut,
    }),
    [ready, serverUrl, session, api, signIn, signOut],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
