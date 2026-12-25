import { randomUUID } from 'node:crypto';
import { createApiClient } from '@macrotracker/api-client';
import { SessionProvider, createSync, useSession, type SessionState } from '@macrotracker/mobile-core';
import {
  SqliteStore,
  SyncEngine,
  SyncHttpError,
  apiTransport,
  type LocalDomain,
  type SyncEngineOptions,
} from '@macrotracker/mobile-core/sync';
import { FakeHost, FakeNetwork, FakeServer as CoreServer } from '@macrotracker/mobile-core/test/fake-server';
import { FITNESS_SYNC, PHOTO_SYNC } from '@macrotracker/shared';
import { act, render, waitFor } from '@testing-library/react-native';
import { createElement, type ReactNode } from 'react';
import { fitTables } from '../../src/db/schema';
import { LOCAL_SCHEMA_VERSION } from '../../src/sync/types';
import { testDb } from '../../test/db';
import { device, type Device } from '../../test/device';
import { FakeServer } from '../../test/fake-server';
import { rng, sampleRow } from '../../test/rows';
import { ManualClock, settle } from '../../test/timers';
import { TOY_SYNC, toyDb, toyDomain, type ToyTable } from '../../test/toy-domain';

/*
 * An app that syncs only some of a domain's tables (PHOTO_SYNC: Fitness's
 * photo rows), from a server that may not know the pull's `tables` or not
 * serve the domain at all.
 */

const mockSecure = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockSecure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockSecure.set(k, v),
  deleteItemAsync: async (k: string) => void mockSecure.delete(k),
}));
jest.mock('expo-device', () => ({ deviceName: 'Test phone', modelName: null }));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));

type PhotoTable = 'fit_progress_photos';
type Row = Record<string, unknown>;
const PHOTOS = 'fit_progress_photos';

const photoDomain: LocalDomain<PhotoTable> = {
  def: PHOTO_SYNC,
  tables: { fit_progress_photos: fitTables.fit_progress_photos },
  schemaVersion: LOCAL_SCHEMA_VERSION,
  part: true,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The fake server behind HTTP, as a phone meets it. */
class Host {
  /** The domain's routes are there. */
  served = true;
  /** It knows the pull's `tables`: the server that's live now doesn't. */
  knowsTables = false;
  /** Requests received, as `endpoint?query`. */
  seen: string[] = [];

  constructor(readonly server: FakeServer) {}

  fetch = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const endpoint = url.pathname.replace('/fitness/v1/sync/', '');
    this.seen.push(`${endpoint}${decodeURIComponent(url.search)}`);
    if (!this.served)
      return json({ error: { code: 'not_found', message: 'No such route', request_id: 'r' } }, 404);
    const body = req.method === 'POST' ? ((await req.json()) as never) : (undefined as never);
    try {
      if (endpoint === 'status') return json(this.server.status());
      if (endpoint === 'push') return json(this.server.push(body));
      if (endpoint === 'bootstrap') return json(this.server.bootstrap(body));
      const [since, limit] = [Number(url.searchParams.get('since')), Number(url.searchParams.get('limit'))];
      const tables = url.searchParams.get('tables');
      return json(
        this.knowsTables && tables ? this.some(since, limit, tables) : this.server.pull(since, limit),
      );
    } catch (e) {
      if (!(e instanceof SyncHttpError)) throw e;
      return json({ error: { code: e.code, message: e.message, request_id: 'r' } }, e.status);
    }
  };

  /** The real server's pull with `tables` (apps/api/test/int/sync-tables.test.ts). */
  private some(since: number, limit: number, tables: string) {
    const page = this.server.pull(since, Number.MAX_SAFE_INTEGER);
    const all = page.changes.filter((c) => tables.split(',').includes(c.table));
    const changes = all.slice(0, limit);
    const has_more = all.length > limit;
    return { ...page, changes, has_more, next: has_more ? changes.at(-1)!.rev : page.next };
  }
}

/** A phone that keeps only the photo rows. */
async function photoPhone(
  host: Host,
  clock: ManualClock,
  { skewMs = 0, ...options }: { skewMs?: number } & Partial<SyncEngineOptions<PhotoTable>> = {},
) {
  const net = { fetch: host.fetch };
  const now = () => clock.now() + skewMs;
  const db = await testDb();
  const store = new SqliteStore(db, photoDomain, { uuid: randomUUID, now });
  const api = createApiClient({
    baseUrl: 'http://h',
    getAccessToken: () => 't',
    fetch: (r) => net.fetch(r),
  });
  const engine = new SyncEngine({
    store,
    transport: apiTransport<PhotoTable>(api, PHOTO_SYNC.name, undefined, PHOTO_SYNC.tables),
    schemaVersion: LOCAL_SCHEMA_VERSION,
    now,
    timers: clock,
    random: () => 0.5,
    ...options,
  });
  const add = async (over: Row = {}) => {
    const row = sampleRow(PHOTOS, { id: randomUUID(), ...over });
    await store.write([{ table: PHOTOS, op: 'upsert', row }]);
    return row;
  };
  return { db, store, engine, net, add, photos: () => store.rows(PHOTOS) };
}

const onServer = (server: FakeServer) =>
  Object.entries(server.snapshot())
    .filter(([key]) => key.startsWith(`${PHOTOS}/`))
    .map(([, row]) => row);

let clock: ManualClock;
let server: FakeServer;
let host: Host;
beforeEach(() => {
  mockSecure.clear();
  clock = new ManualClock();
  server = new FakeServer({ now: clock.now });
  host = new Host(server);
});

/** Fitness on another phone, with `n` workouts synced. */
async function fitnessPhone(n: number): Promise<Device> {
  const d = await device(server, { clock });
  for (let i = 0; i < n; i++) {
    await d.store.write([{ table: 'fit_workouts', op: 'upsert', row: sampleRow('fit_workouts') }]);
  }
  await d.engine.sync();
  return d;
}

it('PHOTO_SYNC is Fitness’s domain with one table', () => {
  expect(PHOTO_SYNC).toMatchObject({
    name: FITNESS_SYNC.name,
    schema: FITNESS_SYNC.schema,
    tables: [PHOTOS],
  });
  expect(Object.keys(PHOTO_SYNC.rows)).toEqual([PHOTOS]);
  expect(PHOTO_SYNC.rows[PHOTOS]).toBe(FITNESS_SYNC.rows[PHOTOS]);
});

describe('a server that ignores `tables`', () => {
  it('pages of nothing but workouts move the cursor and store nothing', async () => {
    const fitness = await fitnessPhone(5);
    const phone = await photoPhone(host, clock, { pullLimit: 2 });
    expect(await phone.engine.sync()).toMatchObject({ phase: 'idle', error: null, pending: 0 });
    expect(host.seen.filter((r) => r.startsWith('pull'))).toEqual([
      `pull?since=0&limit=2&tables=${PHOTOS}`,
      `pull?since=2&limit=2&tables=${PHOTOS}`,
      `pull?since=4&limit=2&tables=${PHOTOS}`,
    ]);
    expect((await phone.store.meta()).cursor).toBe(5);
    expect(await phone.photos()).toEqual([]);
    expect(phone.db.select().from(fitTables.fit_workouts).all()).toEqual([]);

    // A photo after them arrives, and only what's new is asked for.
    const row = sampleRow(PHOTOS);
    await fitness.store.write([{ table: PHOTOS, op: 'upsert', row }]);
    await fitness.engine.sync();
    host.seen = [];
    await phone.engine.sync();
    expect(host.seen).toEqual(['status', `pull?since=5&limit=2&tables=${PHOTOS}`]);
    expect(await phone.photos()).toStrictEqual([row]);

    // Nothing new: no pull at all.
    host.seen = [];
    await phone.engine.sync();
    expect(host.seen).toEqual(['status']);
  });

  it('a server restored from a backup gets the lost photos back', async () => {
    await fitnessPhone(1);
    const phone = await photoPhone(host, clock);
    await phone.engine.sync();
    const backup = server.backup();
    const row = await phone.add();
    await phone.engine.sync();
    server.restore(backup);
    await phone.engine.sync();
    expect(onServer(server)).toStrictEqual([row]);
    expect(await phone.photos()).toStrictEqual([row]);
  });
});

/** Across all seeds, so the run proves it hit the interesting cases. */
const seen = {
  stale: 0,
  duplicate: 0,
  skippedPending: 0,
  undo: 0,
  deletes: 0,
  offline: 0,
  off: 0,
  midFlight: 0,
};

/**
 * Two Fitness phones and two photo phones on one account edit the same
 * photos, while Fitness also logs workouts. Once everyone has synced, all
 * hold the server's photos, and the photo phones nothing else.
 */
async function run(seed: number, steps: number, knowsTables: boolean) {
  const r = rng(seed);
  host.knowsTables = knowsTables;
  const full = [
    await device(server, { clock, skewMs: -r.int(3000), random: r.next }),
    await device(server, { clock, random: r.next }),
  ];
  const part = [
    await photoPhone(host, clock, { skewMs: r.int(3000), pullLimit: 3, optional: true, random: r.next }),
    await photoPhone(host, clock, { pullLimit: 3, optional: true, random: r.next }),
  ];
  const phones = [...full, ...part].map((p) => ({
    // Both kinds of store write photo rows alike.
    store: p.store as SqliteStore<PhotoTable>,
    engine: p.engine as { sync: () => Promise<unknown>; getSnapshot: SyncEngine<PhotoTable>['getSnapshot'] },
    trash: new Map<string, Row>(),
  }));
  type Phone = (typeof phones)[number];
  const created = new Set<string>();
  const everDeleted = new Set<string>();

  const edit = async (p: Phone, step: number) => {
    const rows = await p.store.rows(PHOTOS);
    const roll = r.next();
    if (roll < 0.35 || rows.length === 0) {
      const row = sampleRow(PHOTOS, { note: `new ${step}` }, r.uuid);
      created.add(String(row.id));
      await p.store.write([{ table: PHOTOS, op: 'upsert', row }]);
    } else if (roll < 0.75) {
      const row = { ...r.pick(rows), note: `edit ${step}`, pose: r.pick(['front', 'side', 'back']) };
      await p.store.write([{ table: PHOTOS, op: 'upsert', row }]);
    } else if (roll < 0.9) {
      const row = r.pick(rows);
      seen.deletes++;
      everDeleted.add(String(row.id));
      p.trash.set(String(row.id), row);
      await p.store.write([{ table: PHOTOS, op: 'delete', id: String(row.id) }]);
    } else if (p.trash.size > 0) {
      seen.undo++;
      await p.store.write([{ table: PHOTOS, op: 'upsert', row: r.pick([...p.trash.values()]) }]);
    }
  };

  // The photo phones' connection: no answer, a lost one, Fitness switched off, or an edit while it's on its way.
  part.forEach((p, i) => {
    p.net.fetch = async (req) => {
      const x = r.next();
      if (x < 0.05) {
        seen.offline++;
        throw new TypeError('Network request failed');
      }
      if (x < 0.1) {
        seen.off++;
        return json({ error: { code: 'not_found', message: 'No such route', request_id: 'r' } }, 404);
      }
      const answer = await host.fetch(req);
      if (x < 0.15) throw new TypeError('Network request failed');
      clock.t += r.int(400);
      if (x < 0.35) {
        seen.midFlight++;
        await edit(phones[full.length + i]!, 100_000 + seen.midFlight);
      }
      return answer;
    };
  });

  for (let step = 0; step < steps; step++) {
    clock.t += 1 + r.int(1500);
    const roll = r.next();
    if (roll < 0.2) {
      const row = sampleRow('fit_workouts', { notes: `#${step}` }, r.uuid);
      await r.pick(full).store.write([{ table: 'fit_workouts', op: 'upsert', row }]);
    } else if (roll < 0.7) await edit(r.pick(phones), step);
    else await r.pick(phones).engine.sync();
  }

  for (const p of part) p.net.fetch = host.fetch;
  for (const p of phones) {
    for (let i = 0; i < 10; i++) {
      clock.t += 1000;
      await p.engine.sync();
      if (p.engine.getSnapshot().pending === 0) break;
    }
    expect(p.engine.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
  }
  for (const p of phones) await p.engine.sync();

  const byId = (rows: Row[]) => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const truth = byId(onServer(server));
  for (const p of phones) {
    expect(byId(await p.store.rows(PHOTOS))).toStrictEqual(truth);
    seen.skippedPending += p.store.stats.skippedPending;
  }
  for (const p of part) {
    expect(p.db.select().from(fitTables.fit_workouts).all()).toEqual([]);
    expect((await p.store.meta()).cursor).toBe(server.rev);
  }
  const ids = truth.map((row) => row.id);
  for (const id of created) if (!everDeleted.has(id)) expect(ids).toContain(id);
  seen.stale += server.results.stale;
  seen.duplicate += server.results.duplicate;
  return truth.length;
}

describe('photo phones converge with Fitness phones', () => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  it.each(seeds)('on a server that ignores `tables` (seed %i)', async (seed) => {
    expect(await run(seed, 120, false)).toBeGreaterThan(0);
  });
  it.each(seeds)('on a server that knows `tables` (seed %i)', async (seed) => {
    expect(await run(seed, 120, true)).toBeGreaterThan(0);
  });
  it('exercised conflicts, retries, undo, deletes, lost connections and a domain switched off', () => {
    for (const [what, n] of Object.entries(seen)) expect([what, n > 0]).toEqual([what, true]);
  });
});

describe('a server without the domain', () => {
  beforeEach(() => void (host.served = false));

  it('is no error for an optional sync, which keeps its changes and sends them once served', async () => {
    const phone = await photoPhone(host, clock, { optional: true });
    const row = await phone.add();
    expect(phone.engine.getSnapshot().served).not.toBe(false);
    expect(await phone.engine.sync()).toMatchObject({
      phase: 'idle',
      served: false,
      error: null,
      retryAt: null,
      pending: 1,
      lastSyncedAt: null,
    });
    expect(clock.delays()).toEqual([]);

    host.served = true;
    phone.engine.trigger('manual');
    await waitFor(() => expect(phone.engine.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0 }));
    expect(phone.engine.getSnapshot().served).toBe(true);
    expect(onServer(server)).toStrictEqual([row]);
  });

  it('isn’t asked again by an edit or the app coming back, only by Sync Now or the next start', async () => {
    const phone = await photoPhone(host, clock, { optional: true });
    await phone.engine.sync();
    expect(host.seen).toEqual(['status']);

    await phone.add();
    phone.engine.trigger('local-write');
    phone.engine.trigger('foreground');
    clock.advance(3_600_000);
    await settle();
    expect(host.seen).toEqual(['status']);
    // The edit is counted all the same.
    expect(phone.engine.getSnapshot()).toMatchObject({ phase: 'idle', served: false, pending: 1 });

    phone.engine.trigger('manual');
    await settle();
    phone.engine.trigger('start');
    await settle();
    expect(host.seen).toEqual(['status', 'status', 'status']);
  });

  it('isn’t asked again by an edit made while it was answering', async () => {
    const phone = await photoPhone(host, clock, { optional: true });
    phone.net.fetch = async (req) => {
      const answer = await host.fetch(req);
      await phone.add();
      phone.engine.trigger('local-write');
      phone.engine.trigger('foreground');
      return answer;
    };
    await phone.engine.sync();
    clock.advance(3_600_000);
    await settle();
    expect(host.seen).toEqual(['status']);
    expect(phone.engine.getSnapshot()).toMatchObject({ phase: 'idle', served: false, pending: 1 });
  });

  it('a domain switched off between two requests keeps the change', async () => {
    host.served = true;
    const phone = await photoPhone(host, clock, { optional: true });
    await phone.engine.sync();
    const row = await phone.add();
    phone.net.fetch = async (req) => {
      const answer = await host.fetch(req);
      host.served = false; // after status, before push
      return answer;
    };
    expect(await phone.engine.sync()).toMatchObject({ phase: 'idle', served: false, pending: 1 });
    host.served = true;
    phone.net.fetch = host.fetch;
    expect(await phone.engine.sync()).toMatchObject({ phase: 'idle', served: true, pending: 0 });
    expect(onServer(server)).toStrictEqual([row]);
  });

  it('served again but failing is an error with retries, as ever', async () => {
    const phone = await photoPhone(host, clock, { optional: true });
    await phone.engine.sync();
    host.served = true;
    await phone.add();
    phone.net.fetch = async (req) =>
      req.method === 'POST' ? json({ error: { code: 'down', message: 'Down' } }, 503) : host.fetch(req);
    expect(await phone.engine.sync()).toMatchObject({ phase: 'error', served: true, pending: 1 });
    expect(clock.delays()).toHaveLength(1);
  });

  it('is still an error without `optional`', async () => {
    const phone = await photoPhone(host, clock);
    const s = await phone.engine.sync();
    expect(s).toMatchObject({ phase: 'error', error: { code: 'not_found' }, retryAt: null });
    expect(s.served).toBeUndefined();
    phone.engine.trigger('foreground');
    await settle();
    expect(host.seen).toEqual(['status', 'status']);
  });
});

describe('createSync', () => {
  const AT = 'http://h:8080';
  const ME = '00000000-0000-4000-8000-000000000001';
  const notesOnly: LocalDomain<ToyTable> = {
    ...toyDomain,
    def: { ...TOY_SYNC, tables: ['notes'] },
    part: true,
  };
  const saved = (over: Row = {}) => ({
    accessToken: 'access-0',
    refreshToken: 'refresh-0',
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    email: 'me@example.com',
    userId: ME,
    ...over,
  });
  let net: FakeNetwork<ToyTable>;
  let toyHost: FakeHost<ToyTable>;
  let data: CoreServer<ToyTable>;
  let pulls: string[];
  beforeEach(() => {
    net = new FakeNetwork();
    toyHost = new FakeHost('toy');
    data = new CoreServer<ToyTable>({ def: TOY_SYNC, now: Date.now, accountId: ME });
    toyHost.accounts.set('me@example.com', { id: ME, password: 'pw', data });
    toyHost.sessions.set('0', { email: 'me@example.com', live: true });
    net.at.set(AT, toyHost);
    pulls = [];
    global.fetch = (async (input: Request) => {
      if (input.url.includes('/pull')) pulls.push(decodeURIComponent(input.url.split('?')[1]!));
      return net.fetch(input);
    }) as typeof fetch;
    mockSecure.set('toy.server_url', AT);
    mockSecure.set('toy.session', JSON.stringify(saved()));
  });

  async function launch(options: { optional?: boolean; domain?: LocalDomain<ToyTable> }) {
    const db = await toyDb();
    const sync = createSync({ open: async () => db, domain: toyDomain, ...options });
    const app = {} as {
      status: ReturnType<typeof sync.useSyncStatus>;
      session: SessionState;
      store: ReturnType<typeof sync.useLocalData>['store'];
      first?: boolean;
    };
    function Probe(): ReactNode {
      app.status = sync.useSyncStatus();
      app.session = useSession();
      app.store = sync.useLocalData().store;
      app.first ??= app.status.served;
      return null;
    }
    const ui = await render(
      createElement(SessionProvider, {
        storagePrefix: 'toy',
        children: createElement(sync.SyncProvider, null, createElement(Probe)),
      }),
    );
    await waitFor(() => expect(app.session.ready && app.store !== null).toBe(true));
    return Object.assign(app, { kill: () => act(async () => ui.unmount()) });
  }

  it('asks for the tables of a part, and for none otherwise', async () => {
    const rows = [
      { table: 'notes' as const, row: { id: 'n', body: 'b', done: 0, tags: null } },
      { table: 'a_prefs' as const, row: { key: 'k', value: 'v' } },
    ];
    data.bootstrap({ schema_version: 5, rows });
    const part = await launch({ domain: notesOnly });
    await waitFor(() => expect(part.status.lastSyncedAt).not.toBeNull());
    expect(pulls).toEqual(['since=0&limit=500&tables=notes']);
    expect(await part.store!.rows('notes')).toEqual([rows[0]!.row]);
    await part.kill();

    pulls = [];
    const whole = await launch({});
    await waitFor(() => expect(whole.status.lastSyncedAt).not.toBeNull());
    expect(pulls).toEqual(['since=0&limit=500']);
    expect(whole.status.served).toBe(true);
    await whole.kill();
  });

  it('says when the domain isn’t served, until it is', async () => {
    toyHost.tooOld = true;
    const app = await launch({ optional: true });
    expect(app.first).toBe(true);
    await waitFor(() => expect(app.status).toMatchObject({ served: false, phase: 'idle', error: null }));
    toyHost.tooOld = false;
    await act(async () => app.status.syncNow());
    await waitFor(() => expect(app.status).toMatchObject({ served: true, phase: 'idle' }));
    expect(app.status.lastSyncedAt).not.toBeNull();
    await app.kill();
  });

  it('an optional sync leaves a half-made change of servers to the app’s main one', async () => {
    const next = saved({ serverUrl: AT, serverId: '00000000-0000-4000-8000-0000000000bb' });
    mockSecure.set('toy.next', JSON.stringify(next));
    const app = await launch({ optional: true });
    await act(() => settle());
    expect(app.session.unfinished).not.toBeNull();
    expect(mockSecure.has('toy.next')).toBe(true);
    // Nor does it sync until that's settled.
    expect(net.seen).toEqual([]);
    await app.kill();

    // The main one settles it: this phone's data isn't that account's, so the change is dropped.
    const main = await launch({});
    await waitFor(() => expect(main.session.unfinished).toBeNull());
    expect(mockSecure.has('toy.next')).toBe(false);
    await main.kill();
  });
});
