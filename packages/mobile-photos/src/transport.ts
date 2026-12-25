import type { ApiClient } from '@macrotracker/api-client';
import type { PhotoContentType } from '@macrotracker/shared';

/*
 * `/fitness/v1/photos/{sha256}` through the session's API client (so the
 * token, and its refresh, are the session's own). Errors carry the status and
 * the server's code only: never the URL or the bytes, which must not reach
 * logs.
 */

/** The server answered with an error. */
export class PhotoHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PhotoHttpError';
  }
}

/** No answer (offline, timed out). */
export class PhotoNetworkError extends Error {
  constructor() {
    super('The server could not be reached');
    this.name = 'PhotoNetworkError';
  }
}

export interface PhotoTransport {
  /** PUT the image; resolves on 200 or 201, throws PhotoHttpError / PhotoNetworkError otherwise. */
  upload(sha256: string, bytes: Uint8Array, contentType: PhotoContentType): Promise<void>;
  /**
   * GET the image; null when the server has no such image (`photo_not_found`).
   * A server with photos switched off has no route: PhotoHttpError 404 `not_found`.
   */
  download(sha256: string): Promise<Uint8Array | null>;
  /** Whether the server has the image (HEAD). */
  exists(sha256: string): Promise<boolean>;
}

const TIMEOUT_MS = 90_000;
const PATH = '/fitness/v1/photos/{sha256}' as const;

type Answer = { response: Response; error?: unknown; data?: unknown };

async function errorOf(r: Answer): Promise<PhotoHttpError> {
  const e = (r.error as { error?: { code?: string; message?: string } } | undefined)?.error;
  return new PhotoHttpError(
    r.response.status,
    e?.code ?? 'error',
    e?.message ?? `The server answered ${r.response.status}`,
  );
}

export function apiPhotoTransport(api: ApiClient, timeoutMs = TIMEOUT_MS): PhotoTransport {
  async function call(send: (signal: AbortSignal) => Promise<Answer>): Promise<Answer> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      return await send(abort.signal);
    } catch {
      // fetch rejects only when there was no HTTP answer.
      throw new PhotoNetworkError();
    } finally {
      clearTimeout(timer);
    }
  }
  const params = (sha256: string) => ({ path: { sha256 } });

  return {
    async upload(sha256, bytes, contentType) {
      const r = await call((signal) =>
        api.PUT(PATH, {
          params: params(sha256),
          // The raw image: openapi-fetch would JSON-encode it otherwise.
          body: bytes as unknown as string,
          bodySerializer: (b: unknown) => b as BodyInit,
          headers: { 'content-type': contentType },
          signal,
        }),
      );
      if (!r.response.ok) throw await errorOf(r);
    },
    async download(sha256) {
      const r = await call((signal) =>
        api.GET(PATH, { params: params(sha256), parseAs: 'arrayBuffer', signal }),
      );
      if (!r.response.ok) {
        const e = await errorOf(r);
        if (e.code === 'photo_not_found') return null;
        throw e;
      }
      return new Uint8Array(r.data as ArrayBuffer);
    },
    async exists(sha256) {
      // HEAD is the GET route without its body (Fastify serves it); the typed paths don't list it.
      const loose = api as unknown as { HEAD: (path: string, init: object) => Promise<Answer> };
      const r = await call((signal) => loose.HEAD(PATH, { params: params(sha256), signal }));
      if (r.response.status === 404) return false;
      if (!r.response.ok)
        throw new PhotoHttpError(r.response.status, 'error', `The server answered ${r.response.status}`);
      return true;
    },
  };
}
