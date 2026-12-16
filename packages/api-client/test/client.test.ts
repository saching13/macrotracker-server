import { describe, expect, it } from 'vitest';
import { ApiError, createApiClient, unwrap } from '../src/index';

function recorder(status = 200, body: unknown = {}) {
  const seen: Request[] = [];
  const fetch = async (request: Request) => {
    seen.push(request);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { seen, fetch };
}

describe('createApiClient', () => {
  it('sends the access token to the configured server', async () => {
    const { seen, fetch } = recorder(200, { id: 'x' });
    const api = createApiClient({ baseUrl: 'http://100.64.0.7:8080/', getAccessToken: () => 'tok', fetch });
    await api.POST('/v1/auth/logout');
    expect(seen[0]!.url).toBe('http://100.64.0.7:8080/v1/auth/logout');
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer tok');
  });

  it('awaits an async token and omits the header when signed out', async () => {
    const { seen, fetch } = recorder();
    const api = createApiClient({ baseUrl: 'http://h', getAccessToken: async () => null, fetch });
    await api.POST('/v1/auth/logout');
    expect(seen[0]!.headers.has('authorization')).toBe(false);
  });

  it('never sends a bearer token to calls that authenticate themselves', async () => {
    const { seen, fetch } = recorder();
    const api = createApiClient({ baseUrl: 'http://h', getAccessToken: () => 'tok', fetch });
    await api.POST('/v1/auth/refresh', { body: { refresh_token: 'r' } });
    expect(seen[0]!.headers.has('authorization')).toBe(false);
  });
});

describe('onUnauthorized', () => {
  function expiring(code = 'unauthorized') {
    const seen: Request[] = [];
    const fetch = async (request: Request) => {
      seen.push(request);
      const ok = request.headers.get('authorization') === 'Bearer fresh';
      return new Response(JSON.stringify(ok ? { ok: true } : { error: { code } }), {
        status: ok ? 200 : 401,
        headers: { 'content-type': 'application/json' },
      });
    };
    return { seen, fetch };
  }

  it('retries a read once with the fresh token', async () => {
    const { seen, fetch } = expiring();
    let calls = 0;
    const api = createApiClient({
      baseUrl: 'http://h',
      getAccessToken: () => 'stale',
      onUnauthorized: async () => (calls++, 'fresh'),
      fetch,
    });
    const { response } = await api.GET('/v1/me');
    expect(response.status).toBe(200);
    expect(calls).toBe(1);
    expect(seen.map((r) => r.headers.get('authorization'))).toEqual(['Bearer stale', 'Bearer fresh']);
  });

  function client(fetch: (r: Request) => Promise<Response>, token: string | null = 'stale') {
    const state = { calls: 0 };
    const api = createApiClient({
      baseUrl: 'http://h',
      getAccessToken: () => token,
      onUnauthorized: async () => (state.calls++, 'fresh'),
      fetch,
    });
    return { api, state };
  }

  it('resends a DELETE, and sign-out so the device is really signed out', async () => {
    const { seen, fetch } = expiring();
    const { api, state } = client(fetch);
    expect((await api.DELETE('/v1/devices/{id}', { params: { path: { id: 'd' } } })).response.status).toBe(
      200,
    );
    expect((await api.POST('/v1/auth/logout')).response.status).toBe(200);
    expect(state.calls).toBe(2);
    expect(seen.map((r) => r.headers.get('authorization'))).toEqual([
      'Bearer stale',
      'Bearer fresh',
      'Bearer stale',
      'Bearer fresh',
    ]);
  });

  it('refreshes but reports a failed write instead of resending it', async () => {
    const { seen, fetch } = expiring();
    const { api, state } = client(fetch);
    const { response } = await api.POST('/v1/tokens', { body: { name: 't', scopes: [] } as never });
    expect(response.status).toBe(401);
    expect(state.calls).toBe(1);
    expect(seen).toHaveLength(1);
  });

  it('does not refresh for a wrong password or a signed-out call', async () => {
    const wrong = expiring('invalid_credentials');
    const a = client(wrong.fetch);
    const res = await a.api.POST('/v1/auth/change-password', {
      body: { current_password: 'x', new_password: 'y' } as never,
    });
    expect(res.response.status).toBe(401);
    expect(a.state.calls).toBe(0);

    const out = expiring();
    const b = client(out.fetch, null);
    expect((await b.api.GET('/v1/me')).response.status).toBe(401);
    expect(b.state.calls).toBe(0);
    expect(out.seen).toHaveLength(1);
  });

  it('leaves calls that authenticate themselves alone', async () => {
    const { seen, fetch } = expiring();
    let calls = 0;
    const api = createApiClient({
      baseUrl: 'http://h',
      getAccessToken: () => 'stale',
      onUnauthorized: async () => (calls++, 'fresh'),
      fetch,
    });
    await api.POST('/v1/auth/refresh', { body: {} });
    expect(calls).toBe(0);
    expect(seen).toHaveLength(1);
  });
});

describe('unwrap', () => {
  it('throws the server error as an ApiError', async () => {
    const { fetch } = recorder(401, {
      error: { code: 'invalid_credentials', message: 'Wrong email or password' },
    });
    const api = createApiClient({ baseUrl: 'http://h', getAccessToken: () => null, fetch });
    const err = await unwrap(
      api.POST('/v1/auth/login', {
        body: { email: 'a@example.com', password: 'p', device: { name: 'Phone', platform: 'android' } },
      }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'invalid_credentials' });
  });
});

/*
 * React Native's fetch returns responses that aren't `instanceof Response`,
 * and openapi-fetch throws when a middleware hands one of those back. A
 * wrapper with the same surface stands in for it here.
 */
describe('a fetch whose responses are not instanceof Response', () => {
  function foreign(r: Response): Response {
    return {
      get status() {
        return r.status;
      },
      get ok() {
        return r.ok;
      },
      get statusText() {
        return r.statusText;
      },
      get headers() {
        return r.headers;
      },
      get body() {
        return r.body;
      },
      clone: () => foreign(r.clone()),
      json: () => r.json(),
      text: () => r.text(),
      arrayBuffer: () => r.arrayBuffer(),
      blob: () => r.blob(),
    } as unknown as Response;
  }

  it('signs in (no middleware change to the response)', async () => {
    const fetch = async () =>
      foreign(
        new Response(JSON.stringify({ access_token: 'a' }), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    const api = createApiClient({
      baseUrl: 'http://h',
      getAccessToken: () => null,
      onUnauthorized: async () => null,
      fetch,
    });
    const { data } = await api.POST('/v1/auth/login', { body: { email: 'a@b.c', password: 'x' } as never });
    expect(data).toEqual({ access_token: 'a' });
  });

  it('retries a read after a 401 and returns the retried response', async () => {
    const fetch = async (request: Request) => {
      const ok = request.headers.get('authorization') === 'Bearer fresh';
      return foreign(
        new Response(JSON.stringify(ok ? { ok: true } : { error: { code: 'unauthorized' } }), {
          status: ok ? 200 : 401,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    const api = createApiClient({
      baseUrl: 'http://h',
      getAccessToken: () => 'stale',
      onUnauthorized: async () => 'fresh',
      fetch,
    });
    const { data, response } = await api.GET('/v1/me');
    expect(response.status).toBe(200);
    expect(data).toEqual({ ok: true });
  });
});
