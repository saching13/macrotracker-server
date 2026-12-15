import type { ApiClient } from '@macrotracker/api-client';

/*
 * `/fitness/v1/catalog/media/{sha256}` through the session's API client (its
 * token and refresh). Errors never carry the URL or the bytes.
 */

export interface MediaTransport {
  /** GET the file; null when the server doesn't have it (404). Throws when offline or on other errors. */
  download(sha256: string): Promise<Uint8Array | null>;
}

const TIMEOUT_MS = 60_000;

export function apiMediaTransport(api: ApiClient, timeoutMs = TIMEOUT_MS): MediaTransport {
  return {
    async download(sha256) {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), timeoutMs);
      let r;
      try {
        r = await api.GET('/fitness/v1/catalog/media/{sha256}', {
          params: { path: { sha256 } },
          parseAs: 'arrayBuffer',
          signal: abort.signal,
        });
      } catch {
        throw new Error('The server could not be reached');
      } finally {
        clearTimeout(timer);
      }
      if (r.response.status === 404) return null;
      if (!r.response.ok) throw new Error(`The server answered ${r.response.status}`);
      return new Uint8Array(r.data as ArrayBuffer);
    },
  };
}
