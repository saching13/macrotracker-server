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
import type { AccountLink } from './account-link';

/*
 * The signed-in session. The server URL and tokens live in the platform's
 * secure storage (Keychain / Keystore), never in plain app storage. The
 * access token is short-lived; the refresh token (sent in the body, as apps
 * do) gets a new one a minute before it expires.
 *
 * `api` belongs to one sign-in: signing out or in makes a new client, and
 * the old one stops sending a token (and drops its refreshes), so anything
 * still holding it (a sync run) can't act with the next account's session.
 *
 * Changing servers (`openSession`) signs in at another address while the
 * current session goes on. The new one is only in memory until it's accepted,
 * which is all or nothing, also if the app is killed halfway:
 *
 * - Keeping the phone's data: one write saves the new session together with
 *   its address (`serverUrl`), so an address and a token can't be mixed up.
 * - Replacing the data: the new session is first saved beside the current one
 *   (`{prefix}.next`), then one database transaction replaces the data and
 *   marks whose it is now. That transaction decides: on the next start, a
 *   `next` whose account the data belongs to is finished, any other is dropped
 *   (`unfinished`; provider.tsx compares them once the database is open).
 */

interface Stored {
  accessToken: string;
  refreshToken: string;
  /** Unix seconds. */
  expiresAt: number;
  email: string;
  /** The account (user id); absent in sessions saved by older builds. */
  userId?: string;
  /** The session's server, when it came from a change of servers: it then goes before `{prefix}.server_url`. */
  serverUrl?: string;
}

/** A session waiting beside the current one while the phone's data is replaced. */
type StoredNext = Stored & { userId: string; serverUrl: string; serverId: string };

/** How to sign in: with a password, or with an invite or reset link and the password it's to set. */
export type Credentials = { email: string; password: string } | { link: AccountLink; password: string };

export interface AcceptOptions {
  /** The new address leads to the server the current session is on: it can be ended there if the old address is gone. */
  sameServer?: boolean;
  /**
   * Replaces the phone's data with the new account's, in one transaction that
   * also records its account and server (`SqliteStore.replaceAccount`). If it
   * throws, the current session stays.
   */
  replace?: { serverId: string; data: () => Promise<void> };
}

/** A session opened beside the current one, to be accepted or canceled. */
export interface NextSession {
  serverUrl: string;
  email: string;
  userId: string;
  /** Calls the new server with the new session. */
  api: ApiClient;
  /** Makes it the app's session and signs the current one out. If it rejects, nothing has changed. */
  accept: (options?: AcceptOptions) => Promise<void>;
  /** Gives it up, and signs it out on its server if that can be reached. After `accept` it does nothing. */
  cancel: () => void;
}

/** A change of servers the app was stopped in the middle of. */
export interface UnfinishedChange {
  userId: string;
  serverId: string;
  /** The data was replaced: the new session is the app's. */
  finish: () => Promise<void>;
  /** It wasn't: the current session stays. */
  discard: () => Promise<void>;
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
  /** Signs in without touching the current session, if there is one. */
  openSession: (serverUrl: string, credentials: Credentials) => Promise<NextSession>;
  /** Set until the sync provider has settled it; sync waits for that. */
  unfinished: UnfinishedChange | null;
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

const isFresh = (s: Stored) => Date.now() / 1000 < s.expiresAt - 60;

/** How long signing out a session that's given up may take, per address. */
const END_TIMEOUT_MS = 10_000;

/** Signs a session out on its server, at the first of these addresses that answers. Never throws. */
async function endSession(urls: readonly string[], s: Stored): Promise<void> {
  for (const baseUrl of urls) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), END_TIMEOUT_MS);
    const { signal } = abort;
    const anon = createApiClient({ baseUrl, getAccessToken: () => null });
    const renew = () =>
      unwrap(anon.POST('/v1/auth/refresh', { body: { refresh_token: s.refreshToken }, signal })).then(
        (n) => n.access_token,
        () => null,
      );
    const api = createApiClient({
      baseUrl,
      getAccessToken: () => (isFresh(s) ? s.accessToken : renew()),
      onUnauthorized: renew,
    });
    try {
      const { response } = await api.POST('/v1/auth/logout', { signal });
      // 401: it was over already. Anything else isn't this server.
      if (response.ok || response.status === 401) return;
    } catch {
      // No answer here.
    } finally {
      clearTimeout(timer);
    }
  }
}

function parseNext(raw: string | null): StoredNext | null {
  try {
    return raw ? (JSON.parse(raw) as StoredNext) : null;
  } catch {
    return null;
  }
}

export interface SessionProviderProps {
  /**
   * Starts the app's SecureStore keys (`{prefix}.server_url`,
   * `{prefix}.session`, and `{prefix}.next` during a change of servers).
   * Changing it signs everyone out.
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
  const nextKey = `${storagePrefix}.next`;
  const [ready, setReady] = useState(false);
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [session, setSession] = useState<Stored | null>(null);
  const [next, setNext] = useState<StoredNext | null>(null);
  // The latest of each for callbacks that outlive renders.
  const current = useRef<Stored | null>(null);
  const url = useRef<string | null>(null);
  const waiting = useRef<StoredNext | null>(null);
  const refreshing = useRef<Promise<string | null> | null>(null);
  // Bumped on every sign-in and sign-out (not on refresh): which session a client belongs to.
  const generation = useRef(0);
  const [gen, setGen] = useState(0);
  // Changes to the session run one at a time: a refresh answered during a change of servers waits, and is then too late.
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = useCallback(<R,>(run: () => Promise<R>): Promise<R> => {
    const mine = last.current.then(run);
    last.current = mine.catch(() => undefined);
    return mine;
  }, []);

  const show = useCallback((s: Stored | null) => {
    current.current = s;
    setSession(s);
  }, []);
  const showUrl = useCallback((u: string | null) => {
    url.current = u;
    setServerUrl(u);
  }, []);
  const showNext = useCallback((n: StoredNext | null) => {
    waiting.current = n;
    setNext(n);
  }, []);
  /** From here on, clients of the session before this one send no token. */
  const newGeneration = useCallback(() => {
    generation.current += 1;
    refreshing.current = null;
    setGen(generation.current);
  }, []);

  const apply = useCallback(
    async (s: Stored | null) => {
      show(s);
      if (s) await SecureStore.setItemAsync(sessionKey, JSON.stringify(s));
      else await SecureStore.deleteItemAsync(sessionKey);
    },
    [sessionKey, show],
  );
  /** A different session from now on (sign-in, sign-out, or the refresh token refused). */
  const switchTo = useCallback(
    async (s: Stored | null) => {
      newGeneration();
      const dropped = waiting.current !== null;
      showNext(null);
      await apply(s);
      if (dropped) await SecureStore.deleteItemAsync(nextKey);
    },
    [apply, newGeneration, nextKey, showNext],
  );

  useEffect(() => {
    void (async () => {
      try {
        const [savedUrl, raw, rawNext] = await Promise.all([
          SecureStore.getItemAsync(serverKey),
          SecureStore.getItemAsync(sessionKey),
          SecureStore.getItemAsync(nextKey),
        ]);
        const s = raw ? (JSON.parse(raw) as Stored) : null;
        const home = s?.serverUrl ?? savedUrl;
        showUrl(home);
        show(s);
        const n = parseNext(rawNext);
        const finished = n !== null && s?.userId === n.userId && s.serverUrl === n.serverUrl;
        if (n && !finished) showNext(n);
        // The app was stopped after a change of servers, before these last two writes.
        if (rawNext && (!n || finished)) await SecureStore.deleteItemAsync(nextKey);
        if (home && home !== savedUrl) await SecureStore.setItemAsync(serverKey, home);
      } catch (e) {
        console.warn('session:', e instanceof Error ? e.message : e);
      } finally {
        setReady(true);
      }
    })();
  }, [serverKey, sessionKey, nextKey, show, showUrl, showNext]);

  const api = useMemo(() => {
    if (!serverUrl) return null;
    const mine = gen;
    const ours = () => generation.current === mine;
    // A client without a token, for the refresh call itself.
    const anon = createApiClient({ baseUrl: serverUrl, getAccessToken: () => null });
    const refresh = (s: Stored): Promise<string | null> =>
      (refreshing.current ??= (async () => {
        try {
          const answer = await unwrap(
            anon.POST('/v1/auth/refresh', { body: { refresh_token: s.refreshToken } }),
          );
          return await inTurn(async () => {
            // Signed out (or in as someone else) meanwhile: this session is over.
            if (!ours()) return null;
            const n = stored(answer, s.email, s.refreshToken);
            await apply(s.serverUrl ? { ...n, serverUrl: s.serverUrl } : n);
            return n.accessToken;
          });
        } catch (e) {
          // A rejected refresh token means signed out; a network error keeps the session.
          if (e instanceof ApiError && e.status === 401) {
            await inTurn(async () => {
              if (ours()) await switchTo(null);
            });
          }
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
        if (isFresh(s)) return s.accessToken;
        return refresh(s);
      },
      // Revoked or expired early: refresh now (reads are retried once).
      onUnauthorized: async () => {
        const s = current.current;
        return s && ours() ? refresh(s) : null;
      },
    });
  }, [serverUrl, gen, apply, switchTo, inTurn]);

  /** A new session at a server, not the app's yet. */
  const authenticate = useCallback(
    (baseUrl: string, c: Credentials) => {
      const client = createApiClient({ baseUrl, getAccessToken: () => null });
      const body = {
        password: c.password,
        client: 'app' as const,
        device: {
          name: deviceLabel(Device.deviceName ?? Device.modelName ?? 'Phone').slice(0, 80),
          platform:
            Platform.OS === 'ios'
              ? ('ios' as const)
              : Platform.OS === 'android'
                ? ('android' as const)
                : ('other' as const),
        },
      };
      return unwrap(
        'link' in c
          ? client.POST('/v1/auth/complete-link', {
              body: { ...body, type: c.link.type, token_hash: c.link.token },
            })
          : client.POST('/v1/auth/login', { body: { ...body, email: c.email } }),
      );
    },
    [deviceLabel],
  );

  const signIn = useCallback(
    async (at: string, email: string, password: string) => {
      const s = await authenticate(at, { email, password });
      await inTurn(async () => {
        await SecureStore.setItemAsync(serverKey, at);
        showUrl(at);
        await switchTo(stored(s, email));
      });
    },
    [authenticate, inTurn, switchTo, serverKey, showUrl],
  );

  const signOut = useCallback(async () => {
    // Best effort: revoke this device on the server, then forget the tokens.
    await api?.POST('/v1/auth/logout').catch(() => undefined);
    await inTurn(() => switchTo(null));
  }, [api, inTurn, switchTo]);

  /**
   * The change of servers is decided: shows the new session, saves what's
   * left to save, and ends the old one. A write failing here is made up for
   * at the next start, so it isn't an error.
   */
  const complete = useCallback(
    async (s: Stored & { serverUrl: string }, sameServer: boolean) => {
      const before = current.current;
      const from = url.current;
      newGeneration();
      show(s);
      showUrl(s.serverUrl);
      showNext(null);
      try {
        await SecureStore.setItemAsync(sessionKey, JSON.stringify(s));
        await SecureStore.deleteItemAsync(nextKey);
        await SecureStore.setItemAsync(serverKey, s.serverUrl);
      } catch (e) {
        console.warn('session:', e instanceof Error ? e.message : e);
      }
      if (before && from) void endSession(sameServer ? [from, s.serverUrl] : [from], before);
    },
    [newGeneration, show, showUrl, showNext, sessionKey, nextKey, serverKey],
  );

  const openSession = useCallback(
    async (at: string, credentials: Credentials): Promise<NextSession> => {
      const opened = await authenticate(at, credentials);
      const s = { ...stored(opened, opened.user.email), userId: opened.user.id, serverUrl: at };
      const beside = generation.current;
      let over = false;
      return {
        serverUrl: at,
        email: s.email,
        userId: s.userId,
        api: createApiClient({ baseUrl: at, getAccessToken: () => s.accessToken }),
        accept: ({ sameServer = false, replace } = {}) =>
          inTurn(async () => {
            if (over || generation.current !== beside) {
              throw new Error('This sign-in is no longer open. Sign in again.');
            }
            if (replace) {
              const waits: StoredNext = { ...s, serverId: replace.serverId };
              await SecureStore.setItemAsync(nextKey, JSON.stringify(waits));
              try {
                await replace.data();
              } catch (e) {
                // Left behind, it would be dropped at the next start: the data isn't its account's.
                await SecureStore.deleteItemAsync(nextKey).catch(() => undefined);
                throw e;
              }
            } else {
              await SecureStore.setItemAsync(sessionKey, JSON.stringify(s));
            }
            over = true;
            await complete(s, sameServer);
          }),
        cancel: () =>
          void inTurn(async () => {
            if (over) return;
            over = true;
            void endSession([at], s);
          }),
      };
    },
    [authenticate, inTurn, complete, nextKey, sessionKey],
  );

  const unfinished = useMemo<UnfinishedChange | null>(() => {
    if (!next) return null;
    const { serverId, ...s } = next;
    const once = (run: () => Promise<void>) => () =>
      inTurn(async () => {
        if (waiting.current === next) await run();
      });
    return {
      userId: next.userId,
      serverId,
      finish: once(() => complete(s, false)),
      discard: once(async () => {
        showNext(null);
        await SecureStore.deleteItemAsync(nextKey);
        void endSession([s.serverUrl], s);
      }),
    };
  }, [next, inTurn, complete, showNext, nextKey]);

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
      openSession,
      unfinished,
    }),
    [ready, serverUrl, session, api, signIn, signOut, openSession, unfinished],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
