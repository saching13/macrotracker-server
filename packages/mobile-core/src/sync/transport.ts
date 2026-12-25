import { type ApiClient, ApiError, unwrap } from '@macrotracker/api-client';
import type {
  SyncBootstrapBody,
  SyncBootstrapResponse,
  SyncPullResponse,
  SyncPushBody,
  SyncPushResponse,
  SyncStatus,
} from '@macrotracker/shared';
import { SyncAbortedError, SyncHttpError, SyncNetworkError, type SyncTransport } from './types';

/** No answer in this long counts as a dropped connection. */
const TIMEOUT_MS = 30_000;

/**
 * `/{domain}/v1/sync/*` through the generated API client. The client must be
 * bound to one session (see session.tsx): an engine's requests carry only
 * its own session's token. With `tables`, pulls ask for only those (an older
 * server ignores that and sends the domain's others too).
 */
export function apiTransport<T extends string>(
  api: ApiClient,
  domain: string,
  timeoutMs = TIMEOUT_MS,
  tables?: readonly T[],
): SyncTransport<T> {
  async function call<R>(
    send: (signal: AbortSignal) => Promise<{ response: Response }>,
    outer?: AbortSignal,
  ): Promise<R> {
    if (outer?.aborted) throw new SyncAbortedError();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    const stop = () => abort.abort();
    outer?.addEventListener('abort', stop);
    try {
      return (await unwrap(send(abort.signal) as Promise<{ data?: R; response: Response }>)) as R;
    } catch (e) {
      if (outer?.aborted) throw new SyncAbortedError();
      if (e instanceof ApiError) throw new SyncHttpError(e.status, e.code, e.message);
      // fetch rejects (TypeError, AbortError) only when there was no HTTP answer.
      throw new SyncNetworkError(undefined, { cause: e });
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', stop);
    }
  }

  // Every domain serves the same four routes with the same shapes, apart from
  // the table names; the generated client only knows them by full path.
  const path = <E extends string>(endpoint: E) => `/${domain}/v1/sync/${endpoint}` as `/macro/v1/sync/${E}`;
  const only = tables ? { tables: tables.join(',') } : {};
  return {
    status: (o) => call<SyncStatus>((signal) => api.GET(path('status'), { signal }), o?.signal),
    push: (body, o) =>
      call<SyncPushResponse<T>>(
        (signal) => api.POST(path('push'), { body: body as SyncPushBody<never>, signal }),
        o?.signal,
      ),
    pull: (since, limit, o) =>
      call<SyncPullResponse<T>>(
        (signal) => api.GET(path('pull'), { params: { query: { since, limit, ...only } }, signal }),
        o?.signal,
      ),
    bootstrap: (body, o) =>
      call<SyncBootstrapResponse>(
        (signal) => api.POST(path('bootstrap'), { body: body as SyncBootstrapBody<never>, signal }),
        o?.signal,
      ),
  };
}
