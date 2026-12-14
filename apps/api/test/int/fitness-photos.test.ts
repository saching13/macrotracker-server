import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { mkdir, rm, unlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { FITNESS_SYNC_SCHEMA, type FitnessExport, type SyncPushResponse } from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { PHOTO_GC_GRACE_MS, PhotoStore } from '../../src/services/photos.js';
import { EXIF_GPS, jpeg, sha256, webp } from '../fixtures/photos.js';
import { bearer, createUser, photosDir, session, testApp, testConfig, type TestUser } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});

let seed = 0;
/** A fresh, clean JPEG (its own hash). */
const photo = (opts: Parameters<typeof jpeg>[0] = {}) => jpeg({ seed: ++seed, ...opts });

async function signedIn(on = app, user?: TestUser) {
  const u = user ?? (await createUser());
  return { user: u, headers: bearer((await session(on, u)).access_token) };
}

const put = (
  headers: Record<string, string>,
  bytes: Buffer,
  opts: { sha?: string; type?: string; on?: FastifyInstance } = {},
) =>
  (opts.on ?? app).inject({
    method: 'PUT',
    url: `/fitness/v1/photos/${opts.sha ?? sha256(bytes)}`,
    headers: { ...headers, 'content-type': opts.type ?? 'image/jpeg' },
    payload: bytes,
  });

const get = (headers: Record<string, string>, sha: string, on = app) =>
  on.inject({ url: `/fitness/v1/photos/${sha}`, headers });

const fileOf = (userId: string, sha: string) => join(photosDir, userId, sha);

function photoRow(sha: string, id = randomUUID()) {
  return {
    id,
    date: '2026-11-01',
    pose: 'front',
    blob_sha256: sha,
    width: 1,
    height: 1,
    content_type: 'image/jpeg',
    note: null,
  };
}

async function push(
  headers: Record<string, string>,
  changes: { id: string; op: 'insert' | 'update' | 'delete'; row?: Record<string, unknown> }[],
  on = app,
) {
  const now = new Date().toISOString();
  const res = await on.inject({
    method: 'POST',
    url: '/fitness/v1/sync/push',
    headers,
    payload: {
      schema_version: FITNESS_SYNC_SCHEMA.max,
      client_now: now,
      changes: changes.map((c) => ({
        change_id: randomUUID(),
        changed_at: now,
        table: 'fit_progress_photos',
        ...c,
        // The row's id is the change's.
        ...(c.row ? { row: { ...c.row, id: c.id } } : {}),
      })),
    },
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<SyncPushResponse<string>>().results.map((r) => r.result);
}

/** Makes a stored file look older than the grace period. */
const age = (path: string) => utimes(path, new Date(0), new Date(0));

/** Waits for the account's background sweep (the store's per-account lock is first come, first served). */
const settled = (userId: string) => app.deps.photos.read(userId, '0'.repeat(64));

async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
  return check();
}

describe('photo upload and download', () => {
  it('stores the bytes under their hash and serves them back, privately', async () => {
    const { user, headers } = await signedIn();
    const img = photo({ width: 1080, height: 1440 });
    const sha = sha256(img);

    const up = await put(headers, img);
    expect(up.statusCode, up.body).toBe(201);
    expect(up.json()).toEqual({
      sha256: sha,
      content_type: 'image/jpeg',
      size_bytes: img.length,
      width: 1080,
      height: 1440,
      created: true,
    });
    expect(existsSync(fileOf(user.id, sha))).toBe(true);

    // Idempotent: the same bytes again change nothing.
    const again = await put(headers, img);
    expect(again.statusCode).toBe(200);
    expect(again.json().created).toBe(false);

    const res = await get(headers, sha);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toMatch(/^private\b/);
    expect(res.headers['content-length']).toBe(String(img.length));
    expect(res.rawPayload.equals(img)).toBe(true);
  });

  it('serves WebP as WebP', async () => {
    const { headers } = await signedIn();
    const img = webp({ width: 300, height: 400 });
    const up = await put(headers, img, { type: 'image/webp' });
    expect(up.statusCode, up.body).toBe(201);
    expect(up.json()).toMatchObject({ content_type: 'image/webp', width: 300, height: 400 });
    const res = await get(headers, sha256(img));
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.rawPayload.equals(img)).toBe(true);
  });

  it('never serves another account’s photo', async () => {
    const a = await signedIn();
    const b = await signedIn();
    const img = photo();
    const sha = sha256(img);
    expect((await put(a.headers, img)).statusCode).toBe(201);

    const res = await get(b.headers, sha);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('photo_not_found');
    // B uploading the same bytes gets its own copy, not A's.
    expect((await put(b.headers, img)).json().created).toBe(true);
    expect(existsSync(fileOf(b.user.id, sha))).toBe(true);
    expect((await get(a.headers, 'f'.repeat(64))).statusCode).toBe(404);
  });

  it('is for password sessions only, never tokens', async () => {
    const { headers } = await signedIn();
    const img = photo();
    await put(headers, img);
    const pat = await app.inject({
      method: 'POST',
      url: '/v1/tokens',
      headers,
      payload: { name: 'agent', scopes: ['fitness:read', 'fitness:write'] },
    });
    expect(pat.statusCode, pat.body).toBe(201);
    const token = bearer(pat.json().token);
    expect((await get(token, sha256(img))).statusCode).toBe(403);
    expect((await put(token, photo())).statusCode).toBe(403);
    expect((await get({}, sha256(img))).statusCode).toBe(401);
  });

  it('refuses callers without a session before reading the body', async () => {
    const served = await testApp();
    await served.listen({ host: '127.0.0.1', port: 0 });
    const { port } = served.server.address() as AddressInfo;
    const { headers } = await signedIn(served);
    const pat = await served.inject({
      method: 'POST',
      url: '/v1/tokens',
      headers,
      payload: { name: 'agent', scopes: ['fitness:write'] },
    });
    // Announces a 15 MiB image but sends only its first KiB: a server that read the body before
    // authenticating would wait for the rest and never answer.
    const answer = (auth: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const req = request({
          host: '127.0.0.1',
          port,
          method: 'PUT',
          path: `/fitness/v1/photos/${'a'.repeat(64)}`,
          headers: { ...auth, 'content-type': 'image/jpeg', 'content-length': 15 * 1024 * 1024 },
        });
        const timer = setTimeout(() => reject(new Error('no answer before the body was sent')), 5000);
        req.on('response', (res) => {
          clearTimeout(timer);
          res.resume();
          req.destroy();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', () => undefined);
        req.write(Buffer.alloc(1024));
      });
    expect(await answer({})).toBe(401);
    expect(await answer({ authorization: 'Bearer not-a-session' })).toBe(401);
    expect(await answer(bearer(pat.json().token))).toBe(403);
  });

  it('refuses a body whose hash isn’t the path’s, and a malformed hash', async () => {
    const { user, headers } = await signedIn();
    const img = photo();
    const wrong = sha256(photo());
    const res = await put(headers, img, { sha: wrong });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatchObject({ code: 'hash_mismatch', details: { sha256: sha256(img) } });
    expect(existsSync(fileOf(user.id, wrong))).toBe(false);
    expect(existsSync(fileOf(user.id, sha256(img)))).toBe(false);

    expect((await put(headers, img, { sha: sha256(img).toUpperCase() })).statusCode).toBe(400);
    expect((await get(headers, '../../etc/passwd')).statusCode).toBe(404);
    expect((await get(headers, 'abc')).statusCode).toBe(400);
  });

  it('refuses images that still carry metadata, and stores nothing', async () => {
    const { user, headers } = await signedIn();
    const img = photo({ extra: [EXIF_GPS] });
    const res = await put(headers, img);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatchObject({ code: 'photo_metadata', details: { removed: ['APP1 Exif'] } });
    expect(existsSync(join(photosDir, user.id))).toBe(false);

    const exifWebp = await put(headers, webp({ exif: true }), { type: 'image/webp' });
    expect(exifWebp.json().error.code).toBe('photo_metadata');
  });

  it('checks the format by magic bytes', async () => {
    const { headers } = await signedIn();
    // A WebP sent as a JPEG.
    const mislabeled = await put(headers, webp(), { type: 'image/jpeg' });
    expect(mislabeled.statusCode).toBe(422);
    expect(mislabeled.json().error.code).toBe('invalid_image');
    // Not an image at all.
    const junk = await put(headers, Buffer.from('\xff\xd8\xff definitely not a jpeg', 'latin1'));
    expect(junk.json().error.code).toBe('invalid_image');
    // Formats the rows don't allow.
    const png = await put(headers, Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), { type: 'image/png' });
    expect(png.statusCode).toBe(415);
  });

  it('keeps photo bytes and metadata out of the log', async () => {
    const lines: string[] = [];
    const logged = await buildApp({
      config: testConfig({ LOG_LEVEL: 'trace' }),
      logStream: { write: (l) => void lines.push(l) },
    });
    try {
      const { headers } = await signedIn(logged);
      await put(headers, photo({ extra: [EXIF_GPS] }), { on: logged });
      await put(headers, photo(), { on: logged });
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.join('\n')).not.toMatch(/GPS 37|JFIF/);
    } finally {
      await logged.close();
    }
  });
});

describe('photo limits', () => {
  it('has its own size limit, PHOTO_MAX_BYTES', async () => {
    const small = await testApp({ PHOTO_MAX_BYTES: '4096' });
    const { user, headers } = await signedIn(small);
    const big = photo({ pad: 5000 });
    const res = await put(headers, big, { on: small });
    expect(res.statusCode).toBe(413);
    expect(res.json().error).toMatchObject({ code: 'body_too_large', details: { limit_bytes: 4096 } });
    expect(existsSync(fileOf(user.id, sha256(big)))).toBe(false);
    expect((await put(headers, photo(), { on: small })).statusCode).toBe(201);
  });

  it('has its own rate limit, PHOTO_RATE_LIMIT_MAX', async () => {
    const limited = await testApp({ PHOTO_RATE_LIMIT_MAX: '2' });
    const { headers } = await signedIn(limited);
    expect((await put(headers, photo(), { on: limited })).statusCode).toBe(201);
    expect((await put(headers, photo(), { on: limited })).statusCode).toBe(201);
    const third = await put(headers, photo(), { on: limited });
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe('rate_limited');
    // Other routes keep the general limit.
    expect((await limited.inject({ url: '/fitness/v1/sync/status', headers })).statusCode).toBe(200);
  });
});

describe('photo clean-up', () => {
  it('sweeps files no live row names, after the grace period', async () => {
    const { user, headers } = await signedIn();
    const kept = photo();
    const orphan = photo();
    const fresh = photo();
    for (const img of [kept, orphan, fresh]) expect((await put(headers, img)).statusCode).toBe(201);
    const id = randomUUID();
    expect(await push(headers, [{ id, op: 'insert', row: photoRow(sha256(kept)) }])).toEqual(['applied']);
    await settled(user.id);
    await age(fileOf(user.id, sha256(kept)));
    await age(fileOf(user.id, sha256(orphan)));

    // The default grace keeps the fresh orphan (its row may still be on its way).
    expect(await app.deps.photos.sweepUser(user.id)).toBe(1);
    expect(existsSync(fileOf(user.id, sha256(kept)))).toBe(true);
    expect(existsSync(fileOf(user.id, sha256(orphan)))).toBe(false);
    expect(existsSync(fileOf(user.id, sha256(fresh)))).toBe(true);

    // Uploading old bytes again restarts their grace.
    await age(fileOf(user.id, sha256(fresh)));
    await put(headers, fresh);
    expect(await app.deps.photos.sweepUser(user.id)).toBe(0);
    expect(existsSync(fileOf(user.id, sha256(fresh)))).toBe(true);

    // With no grace, all that's left is what a live row names.
    const now = new PhotoStore(app.deps.db, photosDir, { graceMs: 0 });
    expect(await now.sweep()).toMatchObject({ removed: expect.any(Number) });
    expect(readdirSync(join(photosDir, user.id))).toEqual([sha256(kept)]);
    // Its row deleted, the sweep after the push removes it, and the empty folder.
    await push(headers, [{ id, op: 'delete' }]);
    expect(await until(() => !existsSync(join(photosDir, user.id)))).toBe(true);
    expect(await now.sweepUser(user.id)).toBe(0);
  });

  it('removes a photo’s file as soon as its tombstone syncs', async () => {
    const { user, headers } = await signedIn();
    const img = photo();
    const id = randomUUID();
    await put(headers, img);
    await push(headers, [{ id, op: 'insert', row: photoRow(sha256(img), id) }]);
    // A change to another row leaves it be.
    await push(headers, [{ id: randomUUID(), op: 'insert', row: photoRow(sha256(photo())) }]);
    expect(existsSync(fileOf(user.id, sha256(img)))).toBe(true);

    expect(await push(headers, [{ id, op: 'delete' }])).toEqual(['applied']);
    expect(await until(() => !existsSync(fileOf(user.id, sha256(img))))).toBe(true);
  });

  it('keeps a deleted photo’s file when its bytes were uploaded again after the delete', async () => {
    const { user, headers } = await signedIn();
    const img = photo();
    const id = randomUUID();
    await put(headers, img);
    await push(headers, [{ id, op: 'insert', row: photoRow(sha256(img), id) }]);
    // A sweep that started with the delete but runs after a re-upload (its new row still on the way).
    const store = app.deps.photos;
    const at = Date.now();
    await push(headers, [{ id, op: 'delete' }]);
    await new Promise((r) => setTimeout(r, 20));
    await put(headers, img);
    expect(await store.sweepUser(user.id, { rowIds: [id], at })).toBe(0);
    expect(existsSync(fileOf(user.id, sha256(img)))).toBe(true);
  });

  it('sweeps after any photo row change, inserts included', async () => {
    const { user, headers } = await signedIn();
    const orphan = photo();
    await put(headers, orphan);
    await age(fileOf(user.id, sha256(orphan)));
    await push(headers, [{ id: randomUUID(), op: 'insert', row: photoRow(sha256(photo())) }]);
    expect(await until(() => !existsSync(fileOf(user.id, sha256(orphan))))).toBe(true);
  });

  it('keeps bytes uploaded days before their row, and syncing the row restarts their clock', async () => {
    const { user, headers } = await signedIn();
    const img = photo();
    const path = fileOf(user.id, sha256(img));
    await put(headers, img);
    // Two days later the row still hasn't arrived: the hourly sweep keeps the bytes.
    const later = (days: number) =>
      new PhotoStore(app.deps.db, photosDir, { now: () => Date.now() + days * 86_400_000 });
    expect(PHOTO_GC_GRACE_MS).toBeGreaterThan(2 * 86_400_000);
    expect(await later(2).sweep()).toMatchObject({ failed: 0 });
    expect(existsSync(path)).toBe(true);

    // The row arrives; its file's clock restarts (here from a long-past mtime).
    await age(path);
    const before = Date.now();
    await push(headers, [{ id: randomUUID(), op: 'insert', row: photoRow(sha256(img)) }]);
    expect(statSync(path).mtimeMs).toBeGreaterThanOrEqual(before - 1000);
    // And as long as a live row names it, it stays, however old.
    expect(await later(30).sweepUser(user.id)).toBe(0);
    const res = await get(headers, sha256(img));
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(img)).toBe(true);
  });

  it('bootstrap restarts the clock of the files its rows name', async () => {
    const { user, headers } = await signedIn();
    const img = photo();
    const path = fileOf(user.id, sha256(img));
    await put(headers, img);
    await age(path);
    const res = await app.inject({
      method: 'POST',
      url: '/fitness/v1/sync/bootstrap',
      headers,
      payload: {
        schema_version: FITNESS_SYNC_SCHEMA.max,
        rows: [{ table: 'fit_progress_photos', row: photoRow(sha256(img)) }],
      },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(statSync(path).mtimeMs).toBeGreaterThan(Date.now() - 60_000);
  });

  it('a row whose bytes were swept before it arrived: GET is 404 until the device uploads them again', async () => {
    const { user, headers } = await signedIn();
    const img = photo();
    await put(headers, img);
    await age(fileOf(user.id, sha256(img)));
    expect(await app.deps.photos.sweepUser(user.id)).toBe(1);

    await push(headers, [{ id: randomUUID(), op: 'insert', row: photoRow(sha256(img)) }]);
    const missing = await get(headers, sha256(img));
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('photo_not_found');
    expect((await put(headers, img)).statusCode).toBe(201);
    expect((await get(headers, sha256(img))).rawPayload.equals(img)).toBe(true);
  });

  it('deleting an account removes its photo files', async () => {
    const admin = await signedIn(app, await createUser('admin'));
    const { user, headers } = await signedIn();
    const img = photo();
    await put(headers, img);
    await push(headers, [{ id: randomUUID(), op: 'insert', row: photoRow(sha256(img)) }]);
    expect(existsSync(join(photosDir, user.id))).toBe(true);

    const del = await app.inject({
      method: 'DELETE',
      url: `/v1/admin/users/${user.id}`,
      headers: admin.headers,
    });
    expect(del.statusCode, del.body).toBe(204);
    expect(existsSync(join(photosDir, user.id))).toBe(false);
  });
});

describe('photo export', () => {
  it('lists the stored images live rows name, with their URLs', async () => {
    const { headers } = await signedIn();
    const uploaded = photo();
    const gone = photo();
    await put(headers, uploaded);
    await put(headers, gone);
    const goneId = randomUUID();
    await push(headers, [
      { id: randomUUID(), op: 'insert', row: photoRow(sha256(uploaded)) },
      // Not uploaded yet: the row exports, the image isn't listed.
      { id: randomUUID(), op: 'insert', row: photoRow('e'.repeat(64)) },
      { id: goneId, op: 'insert', row: photoRow(sha256(gone), goneId) },
    ]);
    await push(headers, [{ id: goneId, op: 'delete' }]);

    const body = (await app.inject({ url: '/fitness/v1/export', headers })).json<FitnessExport>();
    expect(body.tables.fit_progress_photos).toHaveLength(2);
    expect(body.photos).toEqual([
      {
        sha256: sha256(uploaded),
        content_type: 'image/jpeg',
        size_bytes: uploaded.length,
        url: `http://localhost:8080/fitness/v1/photos/${sha256(uploaded)}`,
      },
    ]);
  });
});

describe('PHOTOS_ENABLED=false', () => {
  it('serves no photo routes, but rows still sync', async () => {
    const off = await testApp({ PHOTOS_ENABLED: 'false' });
    const { headers } = await signedIn(off);
    const img = photo();
    expect((await put(headers, img, { on: off })).statusCode).toBe(404);
    expect((await get(headers, sha256(img), off)).statusCode).toBe(404);
    expect(
      await push(headers, [{ id: randomUUID(), op: 'insert', row: photoRow(sha256(img)) }], off),
    ).toEqual(['applied']);
    const body = (await off.inject({ url: '/fitness/v1/export', headers })).json<FitnessExport>();
    expect(body.tables.fit_progress_photos).toHaveLength(1);
    expect(body.photos).toEqual([]);
    const doc = (await off.inject({ url: '/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths).filter((p) => p.includes('/photos'))).toEqual([]);
  });
});

describe('photo store concurrency', () => {
  /** A promise and the function that settles it. */
  const gate = () => {
    let open!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    return { opened, open };
  };
  const answered = (p: Promise<unknown>) =>
    Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 50))]);

  it('an upload of a file the sweep is removing waits for it, then writes the bytes again', async () => {
    const { user, headers } = await signedIn();
    const img = photo();
    const sha = sha256(img);
    await put(headers, img);
    await age(fileOf(user.id, sha));

    const reached = gate();
    const release = gate();
    const store = new PhotoStore(app.deps.db, photosDir, {
      hooks: {
        beforeUnlink: async () => {
          reached.open();
          await release.opened;
        },
      },
    });
    const sweep = store.sweepUser(user.id);
    await reached.opened;
    // The sweep has decided to unlink. An upload now (through the API's own store) must not report the file
    // stored until the sweep is done with it.
    const upload = put(headers, img);
    expect(await answered(upload)).toBe(false);
    release.open();
    expect(await sweep).toBe(1);
    const res = await upload;
    expect(res.statusCode).toBe(201);
    expect(res.json().created).toBe(true);
    expect(existsSync(fileOf(user.id, sha))).toBe(true);
  });

  it('an upload whose folder vanishes before the write tries again', async () => {
    const { user } = await signedIn();
    const img = photo();
    let removals = 0;
    const store = new PhotoStore(app.deps.db, photosDir, {
      hooks: {
        beforeWrite: async () => {
          if (removals++ === 0) await rm(join(photosDir, user.id), { recursive: true });
        },
      },
    });
    expect(await store.put(user.id, sha256(img), img)).toEqual({ created: true });
    expect(removals).toBe(2);
    expect(existsSync(fileOf(user.id, sha256(img)))).toBe(true);
  });

  it('read streams from the file it checked, and is null once the file is gone', async () => {
    const { user, headers } = await signedIn();
    const img = photo({ pad: 200_000 });
    await put(headers, img);
    const found = await app.deps.photos.read(user.id, sha256(img));
    expect(found).toMatchObject({ contentType: 'image/jpeg', size: img.length });
    // Unlinked after the check: the open handle still reads every byte.
    await unlink(fileOf(user.id, sha256(img)));
    const chunks: Buffer[] = [];
    for await (const chunk of found!.stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(img)).toBe(true);
    expect(await app.deps.photos.read(user.id, sha256(img))).toBeNull();
    expect((await get(headers, sha256(img))).statusCode).toBe(404);
  });

  it('a sweep that fails for one account reports it by id and sweeps the rest', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mt-photos-sweep-'));
    const { user } = await signedIn();
    const broken = randomUUID();
    // Not a folder: reading it fails.
    writeFileSync(join(root, broken), 'x');
    const sha = sha256(photo());
    await mkdir(join(root, user.id));
    writeFileSync(join(root, user.id, sha), 'old');
    await age(join(root, user.id, sha));

    const failures: { userId: string; code: unknown }[] = [];
    const store = new PhotoStore(app.deps.db, root);
    const result = await store.sweep((userId, err) =>
      failures.push({ userId, code: (err as NodeJS.ErrnoException).code }),
    );
    expect(result).toEqual({ users: 2, removed: 1, failed: 1 });
    expect(failures).toEqual([{ userId: broken, code: 'ENOTDIR' }]);
    expect(existsSync(join(root, user.id))).toBe(false);
  });
});
