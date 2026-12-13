import createClient, { type Client, type Middleware } from 'openapi-fetch';
import type { components, paths } from './schema';

export type { components, paths };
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
}

/** Calls that authenticate by themselves (password, link, refresh token). */
const NO_BEARER = /\/auth\/(login|signup|refresh|complete-link)(?:[?#]|$)/;

/**
 * A typed client for the API. Plain fetch, Request and Headers only (no DOM,
 * cookies or `URL` parsing), so it runs unchanged on Hermes.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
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
