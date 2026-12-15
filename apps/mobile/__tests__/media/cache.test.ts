import { MediaCache } from '../../src/media/cache';
import type { KeyValue } from '../../src/workout/kv';
import { cachedCatalog } from '../../src/workout/library';
import { FakeMediaServer, MemoryMediaFiles, picture } from '../../test/media';
import { sha256 } from '../../test/photos';

/* Exercise media: downloaded on demand, checked by hash, kept offline, capped with LRU eviction. */

function setup(maxBytes = 1000) {
  const files = new MemoryMediaFiles();
  const server = new FakeMediaServer();
  let now = 1000;
  const cache = new MediaCache({ files, sha256, maxBytes, now: () => now });
  cache.setTransport(server);
  return { files, server, cache, tick: (ms = 1000) => (now += ms) };
}

describe('MediaCache', () => {
  it('downloads once however many ask, then serves the local file (offline too)', async () => {
    const { files, server, cache } = setup();
    const sha = server.add(picture(1));
    expect(cache.peek(sha)).toBeNull();
    const [a, b] = await Promise.all([cache.load(sha), cache.load(sha)]);
    expect(a).toEqual({ kind: 'local', uri: `file:///exercise-media/${sha}` });
    expect(b).toEqual(a);
    expect(server.calls).toHaveLength(1);
    expect(files.map.has(sha)).toBe(true);
    server.offline = true;
    cache.setTransport(null);
    expect(await cache.load(sha)).toEqual(a);
  });

  it('says missing for a 404 (and doesn’t ask again), unavailable when offline or signed out', async () => {
    const { server, cache } = setup();
    const sha = 'a'.repeat(64);
    expect(await cache.load(sha)).toEqual({ kind: 'missing' });
    expect(await cache.load(sha)).toEqual({ kind: 'missing' });
    expect(server.calls).toHaveLength(1);
    server.offline = true;
    expect(await cache.load('b'.repeat(64))).toEqual({ kind: 'unavailable' });
    cache.setTransport(null);
    expect(await cache.load('c'.repeat(64))).toEqual({ kind: 'unavailable' });
  });

  it('refuses bytes that don’t match their hash', async () => {
    const { files, server, cache } = setup();
    const sha = server.add(picture(1));
    server.stored.set(sha, picture(2));
    expect(await cache.load(sha)).toEqual({ kind: 'unavailable' });
    expect(files.map.size).toBe(0);
  });

  it('evicts the least recently shown past the cap, never the one just downloaded', async () => {
    const { files, server, cache, tick } = setup(250);
    const [a, b, c] = [1, 2, 3].map((s) => server.add(picture(s)));
    await cache.load(a!);
    tick();
    await cache.load(b!);
    tick();
    cache.peek(a!); // a is shown again: b is now the oldest
    tick();
    await cache.load(c!);
    expect([...files.map.keys()].sort()).toEqual([a, c].sort());
    expect(Object.keys(files.usage!).sort()).toEqual([a, c].sort());

    // A bigger file than the cap still stays (it's the one being shown).
    const big = server.add(picture(4, 400));
    tick();
    await cache.load(big);
    expect([...files.map.keys()]).toEqual([big]);
  });

  it('remembers what was shown across app runs', async () => {
    const files = new MemoryMediaFiles();
    const server = new FakeMediaServer();
    const [a, b, c] = [1, 2, 3].map((s) => server.add(picture(s)));
    files.map.set(a!, picture(1));
    files.map.set(b!, picture(2));
    files.usage = { [a!]: 5, [b!]: 1 };
    const cache = new MediaCache({ files, sha256, maxBytes: 250, now: () => 10 });
    cache.setTransport(server);
    await cache.load(c!);
    expect([...files.map.keys()].sort()).toEqual([a, c].sort());
  });

  it('counts pictures shown before the saved times were read', async () => {
    const files = new MemoryMediaFiles();
    const server = new FakeMediaServer();
    const [a, b, c] = [1, 2, 3].map((s) => server.add(picture(s)));
    files.map.set(a!, picture(1));
    files.map.set(b!, picture(2));
    // Saved: b shown after a. This run shows a first (from the phone's files, no download).
    files.usage = { [a!]: 1, [b!]: 5 };
    const cache = new MediaCache({ files, sha256, maxBytes: 250, now: () => 10 });
    cache.setTransport(server);
    expect(cache.peek(a!)).toEqual({ kind: 'local', uri: `file:///exercise-media/${a}` });
    await cache.load(c!);
    expect([...files.map.keys()].sort()).toEqual([a, c].sort());
    expect(files.usage).toEqual({ [a!]: 10, [c!]: 10 });
  });
});

describe('the cached catalog', () => {
  it('reads a catalog cached before it had media as having none', async () => {
    const old = { version: 'v1', exercises: [{ id: 'A', title: 'A' }] };
    const kv = { get: async () => old, set: async () => undefined, delete: async () => undefined };
    const got = await cachedCatalog(kv as unknown as KeyValue);
    expect(got!.exercises[0]!.media).toEqual([]);
  });
});
