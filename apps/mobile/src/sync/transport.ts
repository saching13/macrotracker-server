import { type ApiClient, ApiError, unwrap } from '@macrotracker/api-client';
import type {
  FitnessTable,
  SyncBootstrapResponse,
  SyncPullResponse,
  SyncPushResponse,
  SyncStatus,
} from '@macrotracker/shared';
import { SyncAbortedError, SyncHttpError, SyncNetworkError, type SyncTransport } from './types';

/** No answer in this long counts as a dropped connection. */
const TIMEOUT_MS = 30_000;

/**
 * `/fitness/v1/sync/*` through the generated API client. The client must be
 * bound to one session (see session.tsx): an engine's requests carry only
 * its own session's token.
 */
export function apiTransport(api: ApiClient, timeoutMs = TIMEOUT_MS): SyncTransport {
  async function call<T>(
    send: (signal: AbortSignal) => Promise<{ response: Response }>,
    outer?: AbortSignal,
  ): Promise<T> {
    if (outer?.aborted) throw new SyncAbortedError();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    const stop = () => abort.abort();
    outer?.addEventListener('abort', stop);
    try {
      return (await unwrap(send(abort.signal) as Promise<{ data?: T; response: Response }>)) as T;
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

  return {
    status: (o) => call<SyncStatus>((signal) => api.GET('/fitness/v1/sync/status', { signal }), o?.signal),
    push: (body, o) =>
      call<SyncPushResponse<FitnessTable>>(
        (signal) => api.POST('/fitness/v1/sync/push', { body, signal }),
        o?.signal,
      ),
    pull: (since, limit, o) =>
      call<SyncPullResponse<FitnessTable>>(
        (signal) => api.GET('/fitness/v1/sync/pull', { params: { query: { since, limit } }, signal }),
        o?.signal,
      ),
    bootstrap: (body, o) =>
      call<SyncBootstrapResponse>(
        (signal) => api.POST('/fitness/v1/sync/bootstrap', { body, signal }),
        o?.signal,
      ),
  };
}
