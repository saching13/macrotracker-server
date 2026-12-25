import { createApiClient } from '@macrotracker/api-client';
import { PhotoHttpError, PhotoNetworkError, apiPhotoTransport } from '@macrotracker/mobile-photos/core';
import { jpeg, sha256Sync } from '../../test/photos';

/* The photo routes over the API client: raw bytes both ways, the session's token, errors without URLs. */

const img = jpeg();
const sha = sha256Sync(img);

function client(answer: (req: Request) => Promise<Response> | Response) {
  const seen: { req: Request; body: Uint8Array }[] = [];
  const api = createApiClient({
    baseUrl: 'http://100.64.0.7:8080',
    getAccessToken: () => 'secret-token',
    fetch: async (req) => {
      seen.push({ req, body: new Uint8Array(await req.clone().arrayBuffer()) });
      return answer(req);
    },
  });
  return { t: apiPhotoTransport(api), seen };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string) =>
  json(status, { error: { code, message: `server says ${code}`, request_id: 'r' } });

describe('apiPhotoTransport', () => {
  it('PUTs the raw image with its type and the session’s token', async () => {
    const { t, seen } = client(() =>
      json(201, {
        sha256: sha,
        content_type: 'image/jpeg',
        size_bytes: img.length,
        width: 1,
        height: 1,
        created: true,
      }),
    );
    await t.upload(sha, img, 'image/jpeg');
    expect(seen).toHaveLength(1);
    const { req, body } = seen[0]!;
    expect(req.method).toBe('PUT');
    expect(req.url).toBe(`http://100.64.0.7:8080/fitness/v1/photos/${sha}`);
    expect(req.headers.get('content-type')).toBe('image/jpeg');
    expect(req.headers.get('authorization')).toBe('Bearer secret-token');
    expect(body).toEqual(img);
  });

  it('turns error answers into PhotoHttpError with the server’s code, and no URL or token in it', async () => {
    const { t } = client(() => err(422, 'photo_metadata'));
    const e = await t.upload(sha, img, 'image/jpeg').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PhotoHttpError);
    expect(e).toMatchObject({ status: 422, code: 'photo_metadata' });
    expect(String((e as Error).message)).not.toMatch(/http|secret|photos\//);
  });

  it('a failed fetch is a network error', async () => {
    const { t } = client(() => Promise.reject(new TypeError('Network request failed')));
    await expect(t.upload(sha, img, 'image/jpeg')).rejects.toBeInstanceOf(PhotoNetworkError);
    await expect(t.download(sha)).rejects.toBeInstanceOf(PhotoNetworkError);
  });

  it('GETs the bytes; a missing image is null, a missing route an error', async () => {
    const ok = client(
      () =>
        new Response(img as Uint8Array<ArrayBuffer>, {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        }),
    );
    expect(await ok.t.download(sha)).toEqual(img);
    expect(ok.seen[0]!.req.headers.get('authorization')).toBe('Bearer secret-token');
    expect(await client(() => err(404, 'photo_not_found')).t.download(sha)).toBeNull();
    await expect(client(() => err(404, 'not_found')).t.download(sha)).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
    });
  });

  it('asks with HEAD whether the server has an image', async () => {
    const yes = client(() => new Response(null, { status: 200 }));
    expect(await yes.t.exists(sha)).toBe(true);
    expect(yes.seen[0]!.req.method).toBe('HEAD');
    expect(await client(() => new Response(null, { status: 404 })).t.exists(sha)).toBe(false);
    await expect(client(() => new Response(null, { status: 500 })).t.exists(sha)).rejects.toBeInstanceOf(
      PhotoHttpError,
    );
  });
});
