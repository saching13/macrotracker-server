import {
  interleaveOffSearches,
  OFF_FALLBACK_TIMEOUT_MS,
  OFF_RETRY_DELAY_MS,
  OFF_TIMEOUT_MS,
  offBarcodeRequest,
  offFailure,
  offFallbackSearchRequests,
  offFoundSoFar,
  offSearchRequest,
  offSearchWait,
  parseOffProduct,
  parseOffSearch,
  type OffFailure,
  type OffFoundSoFar,
  type OffMissing,
  type OffProduct,
  type OffRequest,
} from '@macrotracker/shared';

/*
 * Asks Open Food Facts. What to ask and how to read it is in
 * packages/shared/src/foods/off.ts; here are the sending, the waiting, and
 * when to give up. Only the search words, countries and barcode are sent.
 */

/** Why there's no answer; `offFailureText` says it to a person. */
export class OffError extends Error {
  constructor(readonly why: OffFailure) {
    super(`Open Food Facts: ${why}`);
    this.name = 'OffError';
  }
}

/** The caller canceled. Nobody is waiting for the answer, so it's never shown. */
class Canceled extends Error {
  constructor() {
    super('Canceled');
    this.name = 'AbortError';
  }
}

export type OffLookup =
  | { status: 'found'; product: OffProduct }
  | { status: 'not_found' }
  | {
      status: 'incomplete';
      missing: OffMissing[];
      /** The rest of its label, to start a new food from. */
      found: OffFoundSoFar;
    };

export interface OffClient {
  /** Best first. Rejects with an `OffError`, or an `AbortError` once `signal` is aborted. */
  search: (q: string, regions: readonly string[], signal?: AbortSignal) => Promise<OffProduct[]>;
  product: (code: string, signal?: AbortSignal) => Promise<OffLookup>;
}

export interface OffClientOptions {
  fetch: (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>;
  now: () => number;
}

export function createOffClient({ fetch, now }: OffClientOptions): OffClient {
  let searches: number[] = [];

  /** The status and JSON (null when it isn't JSON), or a rejection saying why there's neither. */
  async function ask(request: OffRequest, timeoutMs: number, signal?: AbortSignal) {
    if (signal?.aborted) throw new Canceled();
    const abort = new AbortController();
    let cleanUp = () => undefined as void;
    // Raced, not left to `fetch`, so a phone that ignores the abort still gives up on time.
    const givenUp = new Promise<never>((_, reject) => {
      const stop = (e: Error) => {
        abort.abort();
        reject(e);
      };
      const cancel = () => stop(new Canceled());
      const timer = setTimeout(() => stop(new OffError(offFailure({ aborted: true }))), timeoutMs);
      signal?.addEventListener('abort', cancel);
      cleanUp = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      };
    });
    const answer = async () => {
      let response: Response;
      try {
        response = await fetch(request.url, { headers: request.headers, signal: abort.signal });
      } catch {
        throw new OffError(offFailure({ network: true }));
      }
      const json = await response.json().catch(() => null as unknown);
      return { status: response.status, json: json as unknown };
    };
    try {
      return await Promise.race([answer(), givenUp]);
    } finally {
      cleanUp();
    }
  }

  function readSearch({ status, json }: { status: number; json: unknown }): OffProduct[] {
    const products = status === 200 ? parseOffSearch(json) : null;
    if (!products) throw new OffError(offFailure({ status }));
    return products;
  }

  /** One country's site. They're often overloaded for a moment, so a second try is worth it. */
  async function site(request: OffRequest, signal?: AbortSignal): Promise<OffProduct[]> {
    const again = () =>
      pause(OFF_RETRY_DELAY_MS, signal).then(() => ask(request, OFF_FALLBACK_TIMEOUT_MS, signal));
    const answer = await ask(request, OFF_FALLBACK_TIMEOUT_MS, signal).then(
      (a) => (a.status >= 500 ? again() : a),
      (e: unknown) => {
        if (e instanceof OffError && e.why === 'slow') return again();
        throw e;
      },
    );
    return readSearch(answer);
  }

  return {
    async search(q, regions, signal) {
      const at = now();
      searches = searches.filter((t) => at - t < 60_000);
      if (offSearchWait(searches, at) > 0) throw new OffError('busy');
      searches.push(at);
      const failures: OffError[] = [];
      const failed = (e: unknown) => {
        if (!(e instanceof OffError)) throw e;
        failures.push(e);
        return null;
      };
      const found = await ask(offSearchRequest(q, regions), OFF_TIMEOUT_MS, signal)
        .then(readSearch)
        .catch(failed);
      if (found) return found;
      if (failures[0]!.why === 'busy') throw failures[0]!;
      const lists = await Promise.all(
        offFallbackSearchRequests(q, regions).map((r) => site(r, signal).catch(failed)),
      );
      const answered = lists.filter((l) => l !== null);
      if (answered.length > 0) return interleaveOffSearches(answered);
      // The one that says the most: "offline" only if nothing answered at all.
      const why = (['busy', 'slow', 'unavailable'] as const).find((w) => failures.some((f) => f.why === w));
      throw new OffError(why ?? 'offline');
    },

    async product(code, signal) {
      const { status, json } = await ask(offBarcodeRequest(code), OFF_TIMEOUT_MS, signal);
      if (status !== 200 && status !== 404) throw new OffError(offFailure({ status }));
      const r = parseOffProduct(json, code);
      if (r.ok) return { status: 'found', product: { food: r.food, nutrients: r.nutrients } };
      if (r.reason === 'incomplete') {
        return { status: 'incomplete', missing: r.missing, found: offFoundSoFar(json, code) ?? {} };
      }
      if (r.reason === 'unreadable' && status !== 404) throw new OffError('unavailable');
      return { status: 'not_found' };
    },
  };
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Canceled());
    const cancel = () => {
      clearTimeout(timer);
      reject(new Canceled());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    signal?.addEventListener('abort', cancel);
  });
}

/** The app's one client: the limit on searches is for the whole phone. */
export const offClient = createOffClient({ fetch: (url, init) => fetch(url, init), now: () => Date.now() });
