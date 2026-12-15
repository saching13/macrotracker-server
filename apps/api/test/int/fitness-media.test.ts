import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CatalogResponse, ExerciseMedia, FitExercise } from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { scanLocal, storeFile, writeLocal } from '../../scripts/catalog-media-lib.js';
import { gif, jpeg, png } from '../fixtures/photos.js';
import { bearer, createUser, owner, session, testApp } from './helpers.js';

/*
 * Exercise media: the catalog lists the pictures this server's store has
 * (seeded free-exercise-db ones and the owner's local ones, local first), the
 * version changes with them, and the media route serves listed files only.
 */

const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
let dir: string;
let app: FastifyInstance;
let headers: Record<string, string>;
let seeded: ExerciseMedia[];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'mt-media-int-'));
  app = await testApp({ CATALOG_MEDIA_DIR: dir, CATALOG_MEDIA_RECHECK_MS: '0' });
  headers = bearer((await session(app, await createUser())).access_token);
  const { rows } = await owner.query<{ media: ExerciseMedia[] }>(
    'select media from app.fit_catalog where id = $1',
    [BENCH],
  );
  seeded = rows[0]!.media;
});

beforeEach(() => {
  rmSync(join(dir, 'sha256'), { recursive: true, force: true });
  rmSync(join(dir, 'local.json'), { force: true });
});

const catalog = async () => {
  const res = await app.inject({ url: '/fitness/v1/catalog', headers });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<CatalogResponse>();
};
const benchOf = (c: CatalogResponse) => c.exercises.find((x) => x.id === BENCH)!;
const media = (sha: string, h = headers) =>
  app.inject({ url: `/fitness/v1/catalog/media/${sha}`, headers: h });

function localDir(files: Record<string, Buffer>): string {
  const d = mkdtempSync(join(tmpdir(), 'mt-local-media-'));
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(join(d, rel, '..'), { recursive: true });
    writeFileSync(join(d, rel), data);
  }
  return d;
}

describe('exercise media', () => {
  it('is seeded for the catalog: start and end from free-exercise-db', () => {
    expect(seeded.map((m) => [m.role, m.kind, m.source, m.license, m.path])).toEqual([
      ['start', 'image', 'free-exercise-db', 'Unlicense', `${BENCH}/0.jpg`],
      ['end', 'image', 'free-exercise-db', 'Unlicense', `${BENCH}/1.jpg`],
    ]);
  });

  it('lists only files the store has; the version changes when they arrive', async () => {
    const before = await catalog();
    expect(benchOf(before).media).toEqual([]);
    expect(before.exercises.every((x) => x.media.length === 0)).toBe(true);
    expect((await media(seeded[0]!.sha256)).json().error.code).toBe('media_not_found');

    // As `make catalog-media` stores it (the bytes here are a stand-in: the route serves what's stored).
    const bytes = jpeg({ seed: 42 });
    storeFile(dir, seeded[0]!.sha256, bytes);
    const after = await catalog();
    expect(after.version).not.toBe(before.version);
    expect(benchOf(after).media).toEqual([seeded[0]]);
    const ex = await app.inject({ url: `/fitness/v1/exercises/${BENCH}`, headers });
    expect(ex.json<FitExercise>().media).toEqual([seeded[0]]);
    const list = await app.inject({ url: '/fitness/v1/exercises?q=barbell%20bench%20press', headers });
    expect(list.json<{ exercises: FitExercise[] }>().exercises.find((x) => x.id === BENCH)!.media).toEqual([
      seeded[0],
    ]);

    const res = await media(seeded[0]!.sha256);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(Buffer.from(res.rawPayload).equals(bytes)).toBe(true);

    // A cached copy with the old version is told to refresh; the new one isn't.
    const same = await app.inject({ url: `/fitness/v1/catalog?version=${after.version}`, headers });
    expect(same.json<CatalogResponse>().unchanged).toBe(true);
  });

  it('puts the owner’s local media first, by role, and serves them', async () => {
    storeFile(dir, seeded[0]!.sha256, jpeg({ seed: 1 }));
    storeFile(dir, seeded[1]!.sha256, jpeg({ seed: 2 }));
    const withSeeded = await catalog();
    const scan = scanLocal(
      localDir({ [`${BENCH}/end.png`]: png(8, 6), [`${BENCH}/demo.gif`]: gif(3, 3) }),
      new Set([BENCH]),
    );
    writeLocal(dir, scan);
    const c = await catalog();
    expect(c.version).not.toBe(withSeeded.version);
    const got = benchOf(c).media;
    expect(got.map((m) => [m.role, m.source, m.content_type])).toEqual([
      ['start', 'free-exercise-db', 'image/jpeg'],
      ['end', 'local', 'image/png'],
      ['demo', 'local', 'image/gif'],
    ]);
    expect(got[1]).toMatchObject({ license: 'owner-supplied, not redistributed', width: 8, height: 6 });
    const gifRes = await media(got[2]!.sha256);
    expect(gifRes.statusCode).toBe(200);
    expect(gifRes.headers['content-type']).toBe('image/gif');
    // The seeded end picture is no longer listed, so not served either.
    expect((await media(seeded[1]!.sha256)).statusCode).toBe(404);
  });

  it('never breaks the catalog: a broken local.json or a listed file that is gone is just no media', async () => {
    storeFile(dir, seeded[0]!.sha256, jpeg({ seed: 3 }));
    writeFileSync(join(dir, 'local.json'), '{"version": 1, "entries": [{"catalog_id": 5}]}');
    expect(benchOf(await catalog()).media.map((m) => m.role)).toEqual(['start']);
    const scan = scanLocal(localDir({ [`${BENCH}/start.png`]: png() }), new Set([BENCH]));
    writeLocal(dir, scan);
    rmSync(join(dir, 'sha256', scan.index.entries[0]!.sha256));
    // The local start is gone: the seeded one shows again.
    expect(benchOf(await catalog()).media).toEqual([seeded[0]]);
    rmSync(dir, { recursive: true, force: true });
    expect(benchOf(await catalog()).media).toEqual([]);
    mkdirSync(dir);
  });

  it('serves listed files only, to any signed-in caller', async () => {
    const stray = jpeg({ seed: 77 });
    const { createHash } = await import('node:crypto');
    const straySha = createHash('sha256').update(stray).digest('hex');
    storeFile(dir, straySha, stray);
    storeFile(dir, seeded[0]!.sha256, jpeg({ seed: 4 }));
    await catalog();
    expect((await media(straySha)).statusCode).toBe(404);
    expect((await media('not-a-hash')).statusCode).toBe(400);
    expect((await media(seeded[0]!.sha256, {})).statusCode).toBe(401);

    // Reference data: a personal access token with any scope may fetch it.
    const pat = await app.inject({
      method: 'POST',
      url: '/v1/tokens',
      headers,
      payload: { name: 'agent', scopes: ['mcp:read'] },
    });
    expect((await media(seeded[0]!.sha256, bearer(pat.json().token))).statusCode).toBe(200);
  });
});
