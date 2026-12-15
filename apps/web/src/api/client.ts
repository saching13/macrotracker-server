import { createApiClient, type Middleware, type Session } from '@macrotracker/api-client';

/*
 * The web's side of the shared client (@macrotracker/api-client): the
 * session lives in memory and in cookies, and every request carries a
 * request id.
 */

export { ApiError, type Schemas, type Session, unwrap } from '@macrotracker/api-client';

/**
 * The access token lives only in memory. The refresh token is an httpOnly
 * cookie the browser sends to /v1/auth (never readable by scripts); refresh
 * proves it's us with the `mt_csrf` cookie echoed in a header.
 */
let accessToken: string | null = null;
let expiresAt = 0;
let refreshing: Promise<Session | null> | null = null;
/**
 * The last refresh found no session (signed out). Calls then go without a
 * token instead of refreshing again; a 401 still refreshes, in case another
 * tab signed in meanwhile.
 */
let signedOut = false;
const listeners = new Set<(s: Session | null) => void>();

export function onSessionChange(fn: (s: Session | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setSession(s: Session | null): void {
  accessToken = s?.access_token ?? null;
  expiresAt = s ? s.expires_at * 1000 : 0;
  signedOut = !s;
  for (const fn of listeners) fn(s);
}

function csrfToken(): string {
  const m = /(?:^|;\s*)mt_csrf=([^;]+)/.exec(document.cookie);
  return m ? decodeURIComponent(m[1]!) : '';
}

/** Exchanges the refresh cookie for a new session; null when signed out. */
export function refreshSession(): Promise<Session | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch('/v1/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'x-csrf-token': csrfToken() },
      });
      const s = res.ok ? ((await res.json()) as Session) : null;
      setSession(s);
      return s;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/**
 * A random v4 UUID. `crypto.randomUUID` needs a secure context, and a server
 * on a tailnet or LAN address may be plain HTTP. Request ids, and the ids of
 * rows the web makes (a retried create is then an upsert, never a duplicate).
 */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const withRequestId: Middleware = {
  onRequest({ request }) {
    request.headers.set('x-request-id', newId());
    return request;
  },
};

/**
 * Same origin, with cookies. The shared client skips the token (and so the
 * refresh) for calls that authenticate by themselves (login, sign-up,
 * refresh, complete-link), and retries a read once after a 401.
 */
export const api = createApiClient({
  baseUrl: '',
  credentials: 'include',
  getAccessToken: async () => {
    if (!accessToken && signedOut) return null;
    if (!accessToken || Date.now() > expiresAt - 60_000) await refreshSession();
    return accessToken;
  },
  onUnauthorized: async () => (await refreshSession())?.access_token,
});
api.use(withRequestId);
