import { createApiClient } from '@macrotracker/api-client';
import { apiTransport } from '../../src/sync/transport';
import { SyncAbortedError, SyncNetworkError } from '../../src/sync/types';

/* The HTTP transport's cancellation: an engine's stop() must abort its request in flight. */

/** A fetch that never answers, only rejects when its request is aborted. */
const hanging = (seen: Request[]) => (req: Request) =>
  new Promise<Response>((_, reject) => {
    seen.push(req);
    req.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

describe('apiTransport', () => {
  it('aborts the request in flight when the engine stops', async () => {
    const seen: Request[] = [];
    const api = createApiClient({ baseUrl: 'http://h', getAccessToken: () => 't', fetch: hanging(seen) });
    const stop = new AbortController();
    const status = apiTransport(api).status({ signal: stop.signal });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toHaveLength(1);
    stop.abort();
    await expect(status).rejects.toBeInstanceOf(SyncAbortedError);
    expect(seen[0]!.signal.aborted).toBe(true);
  });

  it('sends nothing once stopped', async () => {
    const seen: Request[] = [];
    const api = createApiClient({ baseUrl: 'http://h', getAccessToken: () => 't', fetch: hanging(seen) });
    const stop = new AbortController();
    stop.abort();
    await expect(apiTransport(api).pull(0, 10, { signal: stop.signal })).rejects.toBeInstanceOf(
      SyncAbortedError,
    );
    expect(seen).toHaveLength(0);
  });

  it('a timeout is a network error, not a stop', async () => {
    const api = createApiClient({ baseUrl: 'http://h', getAccessToken: () => 't', fetch: hanging([]) });
    await expect(
      apiTransport(api, 5).status({ signal: new AbortController().signal }),
    ).rejects.toBeInstanceOf(SyncNetworkError);
  });
});
