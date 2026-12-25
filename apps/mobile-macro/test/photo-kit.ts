import { randomUUID } from 'node:crypto';
import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { FakeServer, type FakeNetwork } from '@macrotracker/mobile-core/test/fake-server';
import { SyncHttpError } from '@macrotracker/mobile-core/sync';
import type { PhotoRow, PickResult } from '@macrotracker/mobile-photos';
import { MemoryFiles, jpeg, sha256, sha256Sync } from '@macrotracker/mobile-photos/test/photos';
import { FITNESS_SYNC, type FitnessTable, type SyncTable } from '@macrotracker/shared';
import { drizzle } from 'drizzle-orm/sql-js';
import initSqlJs from 'sql.js';
import { migratePhotosDb } from '../src/photos/db/migrate';
import * as schema from '../src/photos/db/schema';

/*
 * Progress photos for tests: the phone's photo database, files, camera and
 * library, which jest/setup.ts puts in place of the native ones for every
 * test, and the server's photo rows and images. Generated images only.
 */

// ── the phone ──

export async function photosDb() {
  const db = drizzle(new (await initSqlJs()).Database(), { schema });
  await migratePhotosDb(db);
  return db;
}

/** One database for the file, as the app has one for its life. */
let db: ReturnType<typeof photosDb> | null = null;
export const openPhotosDb = () => (db ??= photosDb());

/** The images on this phone, by hash. */
export const photoFiles = new MemoryFiles();
export const filesModule = { deviceFiles: photoFiles, deviceSha256: sha256 };

/** What the camera or library gives next, and the images behind the addresses it gives. */
export const camera = {
  next: { kind: 'canceled' } as PickResult,
  images: new Map<string, Uint8Array>(),
  /** Waited for while an image is made smaller. */
  resizing: null as Promise<void> | null,
};
export const deviceModule = {
  pickPhoto: async (_from: 'camera' | 'library') => camera.next,
  resizeForUpload: async (uri: string) => {
    await camera.resizing;
    const image = camera.images.get(uri);
    if (!image) throw new Error('No such image');
    return image;
  },
};

/** An image for `photos.add`; each `seed` (0 to 127) is another one. */
export function picked(seed: number) {
  const uri = `file:///picked/${seed}.jpg`;
  camera.images.set(uri, jpeg({ seed, exif: true }));
  return { uri, width: 1536, height: 2048 };
}
export const image = (seed: number) => jpeg({ seed });
export const hashOf = (seed: number) => sha256Sync(image(seed));

/** A phone without photos. */
export async function clearPhone(): Promise<void> {
  const phone = await openPhotosDb();
  for (const t of Object.values(schema)) phone.delete(t).run();
  photoFiles.map.clear();
  camera.images.clear();
  camera.resizing = null;
  camera.next = { kind: 'canceled' };
}

// ── rows ──

/** The row of `image(seed)`. */
export const photoRow = (seed: number, over: Partial<PhotoRow> = {}): PhotoRow => ({
  id: randomUUID(),
  date: '2026-12-01',
  pose: 'front',
  blob_sha256: hashOf(seed),
  width: 1536,
  height: 2048,
  content_type: 'image/jpeg',
  note: null,
  ...over,
});

export const photoRows = (of: SyncDb): PhotoRow[] =>
  of.select().from(schema.fit_progress_photos).all() as PhotoRow[];

// ── servers ──

interface PhotoAccount {
  rows: FakeServer<FitnessTable>;
  images: Map<string, Uint8Array>;
}
interface SeenPhotoRequest {
  origin: string;
  /** `sync/pull`, `photos/{hash}`. */
  what: string;
  method: string;
  /** Whose token it had; null for none that works. */
  email: string | null;
  body: unknown;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refuse = (status: number, code: string) =>
  json({ error: { code, message: code, request_id: 'r' } }, status);

/** The Fitness side of a FakeNetwork's servers: photo rows and images. The rest goes to it. */
export class PhotoNetwork {
  /** False: no Fitness on any server (404). */
  served = true;
  /** False: Fitness, but no photos. */
  images = true;
  /** Refuses every image for this reason (422). */
  refuse: string | null = null;
  readonly seen: SeenPhotoRequest[] = [];
  /** Runs once a request is answered, before the answer is back: wait to hold it. */
  after: ((r: SeenPhotoRequest) => Promise<void> | void) | null = null;
  private readonly accounts = new Map<string, PhotoAccount>();

  constructor(private readonly net: FakeNetwork<SyncTable>) {}

  /** An account's photos on the server. */
  of(email: string): PhotoAccount {
    let a = this.accounts.get(email);
    if (!a) {
      const host = [...this.net.at.values()].find((h) => h !== 'page' && h.accounts.has(email));
      if (!host || host === 'page') throw new Error(`No account ${email}`);
      const { accountId, serverId } = host.accounts.get(email)!.data;
      a = {
        rows: new FakeServer<FitnessTable>({ def: FITNESS_SYNC, now: Date.now, accountId, serverId }),
        images: new Map(),
      };
      this.accounts.set(email, a);
    }
    return a;
  }

  /** Puts photos on the server, as another device would. */
  seed(email: string, ...rows: PhotoRow[]): void {
    this.of(email).rows.bootstrap({
      schema_version: 2,
      rows: rows.map((row) => ({ table: 'fit_progress_photos', row: { ...row } })),
    });
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const m = /^(https?:\/\/[^/]+)\/fitness\/v1\/([^?]*)/.exec(req.url);
    if (!m) return this.net.fetch(req);
    const host = this.net.at.get(m[1]!);
    if (!host || host === 'page') throw new TypeError('Network request failed');
    const session = host.sessions.get((req.headers.get('authorization') ?? '').replace('Bearer access-', ''));
    const what = m[2]!;
    const bytes =
      req.method === 'PUT' || req.method === 'POST' ? new Uint8Array(await req.arrayBuffer()) : null;
    const seen: SeenPhotoRequest = {
      origin: m[1]!,
      what,
      method: req.method,
      email: session?.live ? session.email : null,
      body: req.method === 'POST' ? JSON.parse(new TextDecoder().decode(bytes!)) : bytes,
    };
    this.seen.push(seen);
    const res = this.answer(seen, new URL(req.url).searchParams);
    await this.after?.(seen);
    if (req.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return res;
  };

  private answer({ what, method, email, body }: SeenPhotoRequest, query: URLSearchParams): Response {
    if (!this.served || (!this.images && what.startsWith('photos/'))) return refuse(404, 'not_found');
    if (email === null) return refuse(401, 'unauthorized');
    const { rows, images } = this.of(email);
    if (what.startsWith('photos/')) {
      const sha = what.slice('photos/'.length);
      if (method === 'PUT') {
        if (this.refuse) return refuse(422, this.refuse);
        images.set(sha, body as Uint8Array);
        return json({ sha256: sha }, 201);
      }
      const found = images.get(sha);
      return found ? new Response(found.slice().buffer) : refuse(404, 'photo_not_found');
    }
    try {
      if (what === 'sync/status') return json(rows.status());
      if (what === 'sync/push') return json(rows.push(body as never));
      if (what === 'sync/bootstrap') return json(rows.bootstrap(body as never));
      // As the server that's live now: `tables` is ignored.
      return json(rows.pull(Number(query.get('since')), Number(query.get('limit'))));
    } catch (e) {
      if (e instanceof SyncHttpError) return refuse(e.status, e.code);
      throw e;
    }
  }
}
