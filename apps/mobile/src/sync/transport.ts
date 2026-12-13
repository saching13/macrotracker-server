import { type ApiClient, ApiError, unwrap } from '@macrotracker/api-client';
import type {
  FitnessTable,
  SyncBootstrapResponse,
  SyncPullResponse,
  SyncPushResponse,
  SyncStatus,
} from '@macrotracker/shared';
import { SyncHttpError, SyncNetworkError, type SyncTransport } from './types';

/** No answer in this long counts as a dropped connection. */
const TIMEOUT_MS = 30_000;

/** `/fitness/v1/sync/*` through the generated API client. */
export function apiTransport(api: ApiClient, timeoutMs = TIMEOUT_MS): SyncTransport {
  async function call<T>(send: (signal: AbortSignal) => Promise<{ response: Response }>): Promise<T> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      return (await unwrap(send(abort.signal) as Promise<{ data?: T; response: Response }>)) as T;
    } catch (e) {
      if (e instanceof ApiError) throw new SyncHttpError(e.status, e.code, e.message);
      // fetch rejects (TypeError, AbortError) only when there was no HTTP answer.
      throw new SyncNetworkError(undefined, { cause: e });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    status: () => call<SyncStatus>((signal) => api.GET('/fitness/v1/sync/status', { signal })),
    push: (body) =>
      call<SyncPushResponse<FitnessTable>>((signal) => api.POST('/fitness/v1/sync/push', { body, signal })),
    pull: (since, limit) =>
      call<SyncPullResponse<FitnessTable>>((signal) =>
        api.GET('/fitness/v1/sync/pull', { params: { query: { since, limit } }, signal }),
      ),
    bootstrap: (body) =>
      call<SyncBootstrapResponse>((signal) => api.POST('/fitness/v1/sync/bootstrap', { body, signal })),
  };
}
