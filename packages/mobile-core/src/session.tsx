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
 *
 * `api` belongs to one sign-in: signing out or in makes a new client, and
 * the old one stops sending a token (and drops its refreshes), so anything
 * still holding it (a sync run) can't act with the next account's session.
 */

interface Stored {
  accessToken: string;
  refreshToken: string;
  /** Unix seconds. */
  expiresAt: number;
  email: string;
  /** The account (user id); absent in sessions saved by older builds. */
  userId?: string;
}

export interface SessionState {
  /** False until secure storage has been read. */
  ready: boolean;
  serverUrl: string | null;
  email: string | null;
  /** The signed-in account's user id, when known. */
  userId: string | null;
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
    userId: s.user.id,
  };
}

export interface SessionProviderProps {
  /**
   * Starts the app's SecureStore keys (`{prefix}.server_url`,
   * `{prefix}.session`). Changing it signs everyone out.
   */
  storagePrefix: string;
  /**
   * The name this device gets in the account's list of devices, from the
   * phone's own name (the default). Two apps on one phone can tell themselves
   * apart with it. Pass a function defined outside render.
   */
  deviceLabel?: (phone: string) => string;
  children: ReactNode;
}

const samePhone = (phone: string) => phone;

export function SessionProvider({ storagePrefix, deviceLabel = samePhone, children }: SessionProviderProps) {
  const serverKey = `${storagePrefix}.server_url`;
  const sessionKey = `${storagePrefix}.session`;
  const [ready, setReady] = useState(false);
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [session, setSession] = useState<Stored | null>(null);
  // The latest session for the client's token callback (it outlives renders).
  const current = useRef<Stored | null>(null);
  const refreshing = useRef<Promise<string | null> | null>(null);
  // Bumped on every sign-in and sign-out (not on refresh): which session a client belongs to.
  const generation = useRef(0);
  const [gen, setGen] = useState(0);

  const apply = useCallback(
    async (s: Stored | null) => {
      current.current = s;
      setSession(s);
      if (s) await SecureStore.setItemAsync(sessionKey, JSON.stringify(s));
      else await SecureStore.deleteItemAsync(sessionKey);
    },
    [sessionKey],
  );
  /** A different session from now on (sign-in, sign-out, or the refresh token refused). */
  const switchTo = useCallback(
    async (s: Stored | null) => {
      generation.current += 1;
      refreshing.current = null;
      setGen(generation.current);
      await apply(s);
    },
    [apply],
  );

  useEffect(() => {
    void (async () => {
      try {
        const [url, raw] = await Promise.all([
          SecureStore.getItemAsync(serverKey),
          SecureStore.getItemAsync(sessionKey),
        ]);
        setServerUrl(url);
        const s = raw ? (JSON.parse(raw) as Stored) : null;
        current.current = s;
        setSession(s);
      } finally {
        setReady(true);
      }
    })();
  }, [serverKey, sessionKey]);

  const api = useMemo(() => {
    if (!serverUrl) return null;
    const mine = gen;
    const ours = () => generation.current === mine;
    // A client without a token, for the refresh call itself.
    const anon = createApiClient({ baseUrl: serverUrl, getAccessToken: () => null });
    const refresh = (s: Stored): Promise<string | null> =>
      (refreshing.current ??= (async () => {
        try {
          const next = await unwrap(
            anon.POST('/v1/auth/refresh', { body: { refresh_token: s.refreshToken } }),
          );
          // Signed out (or in as someone else) meanwhile: this session is over.
          if (!ours()) return null;
          const n = stored(next, s.email, s.refreshToken);
          await apply(n);
          return n.accessToken;
        } catch (e) {
          // A rejected refresh token means signed out; a network error keeps the session.
          if (ours() && e instanceof ApiError && e.status === 401) await switchTo(null);
          return null;
        } finally {
          if (ours()) refreshing.current = null;
        }
      })());
    return createApiClient({
      baseUrl: serverUrl,
      getAccessToken: async () => {
        const s = current.current;
        if (!s || !ours()) return null;
        if (Date.now() / 1000 < s.expiresAt - 60) return s.accessToken;
        return refresh(s);
      },
      // Revoked or expired early: refresh now (reads are retried once).
      onUnauthorized: async () => {
        const s = current.current;
        return s && ours() ? refresh(s) : null;
      },
    });
  }, [serverUrl, gen, apply, switchTo]);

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
              name: deviceLabel(Device.deviceName ?? Device.modelName ?? 'Phone').slice(0, 80),
              platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'other',
            },
          },
        }),
      );
      await SecureStore.setItemAsync(serverKey, url);
      setServerUrl(url);
      await switchTo(stored(s, email));
    },
    [switchTo, serverKey, deviceLabel],
  );

  const signOut = useCallback(async () => {
    // Best effort: revoke this device on the server, then forget the tokens.
    await api?.POST('/v1/auth/logout').catch(() => undefined);
    await switchTo(null);
  }, [api, switchTo]);

  const value = useMemo<SessionState>(
    () => ({
      ready,
      serverUrl,
      email: session?.email ?? null,
      userId: session?.userId ?? null,
      signedIn: session !== null,
      api,
      signIn,
      signOut,
    }),
    [ready, serverUrl, session, api, signIn, signOut],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
