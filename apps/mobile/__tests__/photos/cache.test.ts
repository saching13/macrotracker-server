import { PhotoCache } from '@macrotracker/mobile-photos/core';
import { FakePhotoServer, MemoryFiles, jpeg, sha256, sha256Sync } from '../../test/photos';

/* Photos from other devices: downloaded once, checked against their hash, kept by hash; re-upload on 404. */

const img = jpeg({ seed: 7 });
const sha = sha256Sync(img);

function setup() {
  const files = new MemoryFiles();
  const server = new FakePhotoServer();
  const reuploads: string[] = [];
  const queued = new Set<string>();
  const cache = new PhotoCache({
    files,
    sha256,
    reupload: async (s) => {
      reuploads.push(s);
      queued.add(s);
    },
    queued: (s) => queued.has(s),
  });
  cache.setTransport(server);
  return { files, server, cache, reuploads, queued };
}

describe('PhotoCache', () => {
  it('downloads once, keeps the file by hash, and serves it locally after', async () => {
    const { files, server, cache } = setup();
    server.stored.set(sha, { bytes: img, type: 'image/jpeg' });
    expect(cache.peek(sha)).toBeNull();
    const [a, b] = await Promise.all([cache.load(sha), cache.load(sha)]);
    expect(a).toEqual({ kind: 'local', uri: `file:///photos/${sha}` });
    expect(b).toEqual(a);
    expect(server.calls).toEqual([`GET ${sha.slice(0, 8)}`]);
    expect(files.map.get(sha)).toEqual(img);
    await cache.load(sha);
    expect(server.calls).toHaveLength(1);
  });

  it('refuses bytes that don’t match their hash', async () => {
    const { files, server, cache } = setup();
    server.stored.set(sha, { bytes: jpeg({ seed: 8 }), type: 'image/jpeg' });
    expect(await cache.load(sha)).toMatchObject({
      kind: 'unavailable',
      message: expect.stringMatching(/damaged/),
    });
    expect(files.map.size).toBe(0);
  });

  it('says when the image isn’t uploaded yet, the server has photos off, or it’s offline', async () => {
    const { server, cache } = setup();
    expect(await cache.load(sha)).toEqual({ kind: 'not_uploaded' });
    server.disabled = true;
    expect(await cache.load(sha)).toMatchObject({
      kind: 'unavailable',
      message: expect.stringMatching(/switched off/),
    });
    server.disabled = false;
    server.offline = true;
    expect(await cache.load(sha)).toMatchObject({
      kind: 'unavailable',
      message: expect.stringMatching(/connection/),
    });
  });

  it('needs a session to download', async () => {
    const { server, cache } = setup();
    server.stored.set(sha, { bytes: img, type: 'image/jpeg' });
    cache.setTransport(null);
    expect(await cache.load(sha)).toMatchObject({
      kind: 'unavailable',
      message: expect.stringMatching(/Sign in/),
    });
    expect(server.calls).toEqual([]);
  });

  it('downloads at most two at a time', async () => {
    const files = new MemoryFiles();
    let active = 0;
    let most = 0;
    const cache = new PhotoCache({ files, sha256 });
    cache.setTransport({
      upload: async () => undefined,
      exists: async () => true,
      download: async (s) => {
        active++;
        most = Math.max(most, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return s === sha ? img : null;
      },
    });
    const many = ['1', '2', '3', '4', '5'].map((c) => c.repeat(64));
    await Promise.all([...many, sha].map((s) => cache.load(s)));
    expect(most).toBe(2);
  });

  it('queues this phone’s photo for upload again when the server doesn’t have it (once)', async () => {
    const { files, server, cache, reuploads } = setup();
    await files.write(sha, img);
    expect(await cache.verifyUploaded(sha, 'image/jpeg')).toBe(true);
    expect(reuploads).toEqual([sha]);
    expect(await cache.verifyUploaded(sha, 'image/jpeg')).toBe(false);
    expect(server.calls).toEqual([`HEAD ${sha.slice(0, 8)}`]);
  });

  it('doesn’t ask when the server has it, it’s already queued, or the phone lacks it', async () => {
    const a = setup();
    await a.files.write(sha, img);
    a.server.stored.set(sha, { bytes: img, type: 'image/jpeg' });
    expect(await a.cache.verifyUploaded(sha, 'image/jpeg')).toBe(false);
    expect(a.reuploads).toEqual([]);

    const b = setup();
    await b.files.write(sha, img);
    b.queued.add(sha);
    expect(await b.cache.verifyUploaded(sha, 'image/jpeg')).toBe(false);
    expect(b.server.calls).toEqual([]);

    const c = setup();
    expect(await c.cache.verifyUploaded(sha, 'image/jpeg')).toBe(false);
    expect(c.server.calls).toEqual([]);
  });

  it('asks again later when it was offline', async () => {
    const { files, server, cache, reuploads } = setup();
    await files.write(sha, img);
    server.offline = true;
    expect(await cache.verifyUploaded(sha, 'image/jpeg')).toBe(false);
    server.offline = false;
    expect(await cache.verifyUploaded(sha, 'image/jpeg')).toBe(true);
    expect(reuploads).toEqual([sha]);
  });
});
