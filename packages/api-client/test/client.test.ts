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
