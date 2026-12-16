import createClient, { type Client, type Middleware } from 'openapi-fetch';
import type { components, paths } from './schema';

export type { components, Middleware, paths };
export type Schemas = components['schemas'];
export type Session = Schemas['Session'];
export type ApiClient = Client<paths>;

export interface ApiClientOptions {
  /** The server's origin, e.g. `http://100.64.0.7:8080` (no trailing path needed). */
  baseUrl: string;
  /**
   * The current access token, or null when signed out. Called before every
   * request, so it can refresh an expiring token first.
   */
  getAccessToken: () => string | null | undefined | Promise<string | null | undefined>;
  /** Defaults to the global fetch (browsers, React Native, Node). */
  fetch?: (request: Request) => Promise<Response>;
  /** Browsers send the refresh cookie with `include`; apps leave it unset. */
  credentials?: 'include' | 'omit' | 'same-origin';
  /**
   * Called when the server rejects the access token the call carried (401,
   * not a wrong password). Return a fresh token to resend the call once, or
   * null to report the 401. Only calls without a body are resent (GET,
   * DELETE and sign-out: a body can't be sent twice); others refresh and
   * report the 401. A resent call keeps its request id and abort signal.
   */
  onUnauthorized?: () => Promise<string | null | undefined>;
}

/** Calls that authenticate by themselves (password, link, refresh token). */
const NO_BEARER = /\/auth\/(login|signup|refresh|complete-link)(?:[?#]|$)/;
/** Sign-out has no body, so it can be resent: otherwise the device stays signed in on the server. */
const LOGOUT = /\/auth\/logout(?:[?#]|$)/;

function resendable(request: Request): boolean {
  return (
    request.method === 'GET' ||
    request.method === 'DELETE' ||
    (request.method === 'POST' && LOGOUT.test(request.url))
  );
}

/**
 * The response as a global `Response`, which openapi-fetch requires of one a
 * middleware returns. React Native's fetch gives back another class.
 */
async function asResponse(r: Response): Promise<Response> {
  if (r instanceof Response) return r;
  const other = r as Pick<Response, 'arrayBuffer' | 'status' | 'statusText' | 'headers'>;
  const { status, statusText, headers } = other;
  return new Response(await other.arrayBuffer(), { status, statusText, headers });
}

/** A 401 about the token, not about a password the user typed (`invalid_credentials`). */
async function tokenRejected(response: Response): Promise<boolean> {
  try {
    const body = (await response.clone().json()) as { error?: { code?: string } };
    return body?.error?.code !== 'invalid_credentials';
  } catch {
    return true;
  }
}

/**
 * A typed client for the API. Plain fetch, Request and Headers only (no DOM,
 * cookies or `URL` parsing), so it runs unchanged on Hermes.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const doFetch = options.fetch ?? ((request: Request) => fetch(request));
  const client = createClient<paths>({
    baseUrl: options.baseUrl.replace(/\/+$/, ''),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.credentials ? { credentials: options.credentials } : {}),
  });
  const auth: Middleware = {
    async onRequest({ request }) {
      if (NO_BEARER.test(request.url)) return request;
      const token = await options.getAccessToken();
      if (token) request.headers.set('authorization', `Bearer ${token}`);
      return request;
    },
    // Returns undefined to keep the response as it is: openapi-fetch only
    // accepts a returned response that is `instanceof Response`, and on React
    // Native the one fetch gives back isn't (even returned unchanged).
    async onResponse({ request, response }) {
      const { onUnauthorized } = options;
      if (!onUnauthorized || response.status !== 401 || NO_BEARER.test(request.url)) return undefined;
      // Signed out: there was no token to refresh (getAccessToken already tried).
      if (!request.headers.has('authorization')) return undefined;
      if (!(await tokenRejected(response))) return undefined;
      const token = await onUnauthorized();
      if (!token || !resendable(request)) return undefined;
      const headers = new Headers(request.headers);
      headers.set('authorization', `Bearer ${token}`);
      const retried = await doFetch(
        new Request(request.url, {
          method: request.method,
          headers,
          signal: request.signal,
          ...(options.credentials ? { credentials: options.credentials } : {}),
        }),
      );
      return asResponse(retried);
    },
  };
  client.use(auth);
  return client;
}

/** The error the server sent (`{error: {code, message}}`), as an Error. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Unwraps an openapi-fetch result, throwing ApiError on failure. */
export async function unwrap<T>(p: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await p;
  if (response.ok) return data as T;
  const e = (error as { error?: { code?: string; message?: string } } | undefined)?.error;
  throw new ApiError(
    response.status,
    e?.code ?? 'error',
    e?.message ?? `Request failed (${response.status})`,
  );
}
