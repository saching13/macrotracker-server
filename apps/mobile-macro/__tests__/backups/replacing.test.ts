import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SqliteStore, type SyncDb, type WireRow } from '@macrotracker/mobile-core/sync';
import { FakeServer } from '@macrotracker/mobile-core/test/fake-server';
import { rng } from '@macrotracker/mobile-core/test/rng';
import { ManualClock } from '@macrotracker/mobile-core/test/timers';
import { backup, MACRO_SYNC, SYNC_TABLES, type SyncTable } from '@macrotracker/shared';
import { exportOf, readHere, rowsChanged } from '../../src/backups/contents';
import { openFile, packFile } from '../../src/backups/file';
import { replaceEverything, review, type Review } from '../../src/backups/replacing';
import { Canceled, steps } from '../../src/backups/steps';
import { readCopy, undoCopy, withUndoCopy } from '../../src/backups/undo';
import { toggleFavorite } from '../../src/data/actions';
import type { MacroData } from '../../src/data/macro-data';
import { readAccount, replaceAll } from '../../src/data/replace';
import { reference_foods, reference_stars } from '../../src/db/schema';
import { macroDomain } from '../../src/sync/domain';
import type * as files from '../../test/phone-files';
import { sampleRow } from '../../test/rows';
import { idOf, known, newApp, OldApp, whole } from '../../test/two-apps';

/*
 * Export, import and undo on a real database, sync engine and files, against
 * a fake server with the old app and another phone on the same account.
 * Everything in the rows is made up.
 */

jest.mock('expo-file-system', () => jest.requireActual<typeof files>('../../test/phone-files').fileSystem);
jest.mock('expo-sqlite', () => jest.requireActual<typeof files>('../../test/phone-files').sqlite);
const { phone } = jest.requireActual<typeof files>('../../test/phone-files');

const FIXTURES = join(__dirname, '../../../../fixtures/switch');
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));
const go = steps();
const oldRows = JSON.parse(Buffer.from(fixture('old-app-rows.json')).toString()) as Record<string, WireRow[]>;
const copies = () => {
  const dir = join(phone.documents, 'undo-import');
  return existsSync(dir) ? readdirSync(dir) : [];
};
const byId = (rows: readonly WireRow[], key = 'id') =>
  [...rows].sort((a, b) => (String(a[key]) < String(b[key]) ? -1 : 1));

type App = Awaited<ReturnType<typeof newApp>>;
let clock: ManualClock;
let server: FakeServer<SyncTable>;
let r: ReturnType<typeof rng>;

beforeEach(() => {
  clock = new ManualClock();
  server = new FakeServer<SyncTable>({ now: clock.now, def: MACRO_SYNC });
  r = rng(7);
  phone.onWrite = (_name, content) => content;
  phone.onRead = () => undefined;
});

const sync = async (app: App) => {
  clock.t += 1000;
  expect(await app.engine.sync()).toMatchObject({ phase: 'idle', pending: 0 });
};
/** A phone on the account, with everything there is. */
const phoneOn = async () => {
  const app = await newApp(server, clock, r);
  await sync(app);
  return app;
};
const put = (app: App, table: SyncTable, row: WireRow) => app.data.write([{ table, op: 'upsert', row }]);
const reference = (data: MacroData, id: string, source: 'usda' | 'indb', starred = false) => {
  const {
    is_favorite: _f,
    archived: _a,
    nutrients: _n,
    ...row
  } = sampleRow('foods', { id, source, name: id });
  data.db
    .insert(reference_foods)
    .values(row as never)
    .run();
  if (starred) data.db.insert(reference_stars).values({ food_id: id }).run();
};
const run = (app: App, shown: Review, over: Partial<Parameters<typeof replaceEverything>[2]> = {}) =>
  replaceEverything(app.data, shown, {
    replaceAll: (...a) => replaceAll(app.data, ...a),
    finishSync: () => sync(app),
    onStep: () => undefined,
    appVersion: '0.1.0',
    ...over,
  });
const replaced = async (app: App, shown: Review) => {
  expect(await run(app, shown)).toHaveProperty('rows');
  await sync(app);
};
/** Everything a phone has: the rows whatever their order, the stars, and what's offered to go back to. */
const all = ({ data }: App) => {
  const { rows, stars } = readHere(data);
  return {
    rows: Object.fromEntries(SYNC_TABLES.map((t) => [t, byId(rows[t], t === 'app_meta' ? 'key' : 'id')])),
    stars,
    undo: undoCopy(data.db),
  };
};
const ids = (app: App, table: SyncTable) =>
  readAccount(app.data)
    .rows[table].map((w) => idOf(table, w))
    .sort();
const weight = (id: string, kg = 80) => sampleRow('weight_entries', { id, weight_kg: kg });
/** An edit made on the web or another phone. */
const elsewhere = async (table: SyncTable, row: WireRow) => {
  clock.t += 1000;
  server.push({
    schema_version: 11,
    client_now: new Date(clock.t).toISOString(),
    changes: [
      {
        change_id: randomUUID(),
        table,
        id: idOf(table, row),
        op: 'insert',
        changed_at: new Date(clock.t).toISOString(),
        row,
      },
    ],
  } as never);
};
const fileOf = (app: App) =>
  exportOf(app.data, readHere(app.data), { at: new Date(clock.t), appVersion: '0.1.0' });
const truth = () => whole(server.snapshot() as Record<string, WireRow>);
const inAccount = (app: App) =>
  Object.fromEntries(
    SYNC_TABLES.flatMap((t) => readAccount(app.data).rows[t].map((w) => [`${t}/${idOf(t, w)}`, w])),
  );

/** What syncs of the rows the old app has after restoring its own file. */
const oldSynced = (t: SyncTable) =>
  oldRows[t]!.filter((w) =>
    t === 'foods'
      ? !['usda', 'indb'].includes(String(w.source))
      : t !== 'app_meta' || !/^(usda_imported|indb_enabled|backup_|reminder_)/.test(String(w.key)),
  );

describe('the old app’s files', () => {
  it.each([
    ['old-app.json.gz', null],
    ['old-app.json', null],
    ['old-app.json.gz.enc', 'correct horse 42 é'],
  ])('%s brings exactly its rows, here, to the server and to the old app', async (name, password) => {
    const app = await phoneOn();
    const old = new OldApp(server, clock.now);
    // What was there before goes, in every place.
    await put(app, 'weight_entries', weight('mine'));
    old.put('foods', sampleRow('foods', { id: 'theirs' }));
    await old.sync();
    await sync(app);
    await replaced(app, review(app.data, await openFile(fixture(name), password, go)));
    expect(await old.sync()).toBe(true);
    for (const t of SYNC_TABLES) {
      const key = t === 'app_meta' ? 'key' : 'id';
      const want = byId(oldSynced(t), key);
      expect(
        byId(
          readAccount(app.data).rows[t].map((w) => known(t, w)),
          key,
        ),
      ).toEqual(want);
      expect(byId(old.list(t), key)).toEqual(want);
      expect(want.length).toBeGreaterThan(0);
    }
    expect(inAccount(app)).toEqual(truth());
    expect(readHere(app.data).stars).toEqual(['indb-1', 'usda-1']);
    const names = app.data.db
      .select()
      .from(reference_foods)
      .all()
      .map((f) => f.name);
    expect(names.sort()).toEqual(['Made-Up Dal', 'Made-Up Roti']);
    // Again: there’s nothing left to do.
    expect(review(app.data, await openFile(fixture(name), password, go))).toMatchObject({ nothing: true });
  });

  it('with Indian recipes switched off, only those the diary or a recipe uses come', async () => {
    const app = await phoneOn();
    const b = await openFile(fixture('old-app.json.gz'), null, go);
    b.tables.app_meta = b.tables.app_meta!.filter((m) => m.key !== 'indb_enabled');
    await replaced(app, review(app.data, b));
    expect(
      app.data.db
        .select()
        .from(reference_foods)
        .all()
        .map((f) => f.id),
    ).toEqual(['indb-1']);
    expect(readHere(app.data).stars).toEqual(['usda-1']);
  });
});

/** An account with every kind of row, reference foods and stars. */
async function full(app: App) {
  for (const t of SYNC_TABLES) await put(app, t, sampleRow(t, {}, r.uuid));
  await put(app, 'foods', sampleRow('foods', { id: 'f-old', nutrients: null, archived: 1, source: 'off' }));
  await put(app, 'log_entries', sampleRow('log_entries', { id: 'e2', food_id: 'indb-1', kcal: 0.1 + 0.2 }));
  reference(app.data, 'usda-1', 'usda', true);
  reference(app.data, 'usda-2', 'usda');
  reference(app.data, 'indb-1', 'indb', true);
  await sync(app);
}

describe('an exported file', () => {
  it('has the old app’s tables and columns, and nothing of the sign-in, the server or the queue', async () => {
    const app = await phoneOn();
    await full(app);
    await put(app, 'weight_entries', weight('unsent')); // waits to sync
    const [pending] = await app.store.outbox(10);
    const b = fileOf(app);
    expect(Object.keys(b.tables).sort()).toEqual(Object.keys(oldRows).sort());
    for (const [t, rows] of Object.entries(b.tables)) {
      const columns = Object.keys(oldRows[t]![0]!);
      for (const row of rows) {
        const extra = Object.keys(row).filter((c) => !columns.includes(c));
        expect(['archived', 'nutrients']).toEqual(expect.arrayContaining(extra));
        expect(Object.keys(row)).toEqual(expect.arrayContaining(columns));
      }
    }
    const settings = b.tables.app_meta!.map((m) => m.key).sort();
    expect(settings).toEqual(['indb_enabled', 'partial_days', 'usda_imported']);
    const json = backup.backupJson(b);
    for (const secret of [server.accountId, server.serverId, pending!.change_id, 'change_id', 'cursor']) {
      expect(json).not.toContain(secret);
    }
    expect(json).toContain('"unsent"'); // what hasn't synced is in it all the same
    const usda = b.tables.foods!.filter((f) => f.source === 'usda');
    expect(usda.map((f) => [f.id, f.is_favorite, 'nutrients' in f])).toEqual([
      ['usda-1', 1, false],
      ['usda-2', 0, false],
    ]);
  });

  it('gives the same rows to an empty account and to a changed one', async () => {
    const app = await phoneOn();
    await full(app);
    const bytes = await packFile(fileOf(app), 'a password', go);
    const want = all(app);

    await put(app, 'log_entries', sampleRow('log_entries', { id: 'e2', kcal: 5 }));
    await put(app, 'weight_entries', weight('since'));
    await app.data.write([{ table: 'foods', op: 'delete', id: 'f-old' }]);
    await toggleFavorite(app.data, 'usda-1');
    await sync(app);
    const shown = review(app.data, await openFile(bytes, 'a password', go));
    expect(shown).toMatchObject({ written: 2, deleted: 1, nothing: false, unrelated: false });
    await replaced(app, shown);
    expect({ ...all(app), undo: null }).toEqual(want);
    expect(inAccount(app)).toEqual(truth());

    server = new FakeServer<SyncTable>({ now: clock.now, def: MACRO_SYNC });
    const empty = await phoneOn();
    await replaced(empty, review(empty.data, await openFile(bytes, 'a password', go)));
    expect({ ...all(empty), undo: null }).toEqual(want);
    expect(inAccount(empty)).toEqual(truth());
  });
});

describe('Undo Last Import', () => {
  const file = async () => openFile(fixture('old-app.json.gz'), null, go);

  it('goes back to exactly what was there, and forward again', async () => {
    const app = await phoneOn();
    await full(app);
    app.data.db.insert(reference_stars).values({ food_id: 'usda-gone' }).run(); // its food isn't here anymore
    const before = all(app);
    await replaced(app, review(app.data, await file()));
    const after = all(app);
    expect(after.undo).toMatchObject({ at: expect.stringMatching(/^2026-12-01T08:/) });
    expect(copies()).toEqual([after.undo!.file]);

    await replaced(app, review(app.data, await readCopy(after.undo!)));
    expect({ ...all(app), undo: null }).toEqual({ ...before, undo: null });
    expect(inAccount(app)).toEqual(truth());
    expect(copies()).toEqual([all(app).undo!.file]); // one file, the newest

    await replaced(app, review(app.data, await readCopy(all(app).undo!)));
    expect({ ...all(app), undo: null }).toEqual({ ...after, undo: null });
  });

  it.each([
    [
      'the phone is full',
      () => {
        throw new Error('no space at /private/x.json');
      },
    ],
    ['part of it is lost', (_: string, c: string | Uint8Array) => String(c).slice(0, -900)],
    [
      'rows are lost',
      (_: string, c: string | Uint8Array) =>
        String(c).replace(/"weight_entries":\[.*?\]/, '"weight_entries":[]'),
    ],
  ] as [string, typeof phone.onWrite][])('nothing is replaced when %s', async (_what, onWrite) => {
    const app = await phoneOn();
    await full(app);
    await replaced(app, review(app.data, await file()));
    const before = all(app);
    await put(app, 'weight_entries', weight('since'));
    const now = all(app);
    phone.onWrite = onWrite;
    await expect(run(app, review(app.data, await readCopy(before.undo!)))).rejects.toMatchObject({
      title: 'Nothing Was Replaced',
      message: expect.not.stringContaining('json'),
    });
    expect(all(app)).toEqual(now); // the copy from before is still offered
    expect(copies()).toEqual([before.undo!.file]);
  });

  it('when replacing fails, the account, the offer and the files stay as they were', async () => {
    const app = await phoneOn();
    await full(app);
    const before = all(app);
    const shown = review(app.data, await file());
    shown.replacement.indb.push({ id: 'bad' });
    await expect(run(app, shown)).rejects.toThrow();
    expect(all(app)).toEqual(before);
    expect(copies()).toEqual([]);
  });

  it('something failing after the account was replaced doesn’t say it wasn’t', async () => {
    const app = await phoneOn();
    const outcome = await run(app, review(app.data, await file()), {
      replaceAll: async (...a) => {
        await replaceAll(app.data, ...a);
        throw new Error('a screen failed');
      },
    });
    expect(outcome).toHaveProperty('rows');
    expect(copies()).toEqual([undoCopy(app.data.db)!.file]);
  });

  describe('goes with the phone’s data', () => {
    const start = async () => {
      const app = await phoneOn();
      await full(app);
      await replaced(app, review(app.data, await file()));
      const { open, held } = withUndoCopy({
        open: async () => app.data.db,
        held: { count: () => 0, clear: () => undefined },
      });
      await open();
      const store = new SqliteStore(app.data.db as SyncDb, macroDomain, { uuid: randomUUID, held });
      expect(copies()).toHaveLength(1);
      return { app, store, held };
    };
    it.each([
      ['a reset', (s: SqliteStore<SyncTable>) => s.reset()],
      ['another account signing in', (s: SqliteStore<SyncTable>) => s.claim('someone-else')],
      [
        'changing servers',
        (s: SqliteStore<SyncTable>) => s.replaceAccount({ accountId: 'a', serverId: 'b' }),
      ],
    ])('%s', async (_what, clear) => {
      const { app, store } = await start();
      await clear(store);
      expect(undoCopy(app.data.db)).toBeNull();
      await new Promise((done) => setTimeout(done, 0));
      expect(copies()).toEqual([]);
    });
    it('but not if that didn’t happen', async () => {
      const { app, held } = await start();
      const offer = undoCopy(app.data.db);
      expect(() =>
        app.data.db.transaction((tx) => {
          held.clear(tx);
          throw new Error('stopped');
        }),
      ).toThrow('stopped');
      await new Promise((done) => setTimeout(done, 0));
      expect(undoCopy(app.data.db)).toEqual(offer);
      expect(copies()).toEqual([offer!.file]);
    });
    it('and the app’s start deletes a copy it was stopped in', async () => {
      const { app } = await start();
      const { file: kept } = undoCopy(app.data.db)!;
      writeFileSync(join(phone.documents, 'undo-import', 'left.json'), '{');
      await withUndoCopy({
        open: async () => app.data.db,
        held: { count: () => 0, clear: () => undefined },
      }).open();
      expect(copies()).toEqual([kept]);
    });
  });
});

it('a number the server rounded isn’t a change', () => {
  const rows = (weight_kg: number) =>
    ({
      ...Object.fromEntries(SYNC_TABLES.map((t) => [t, []])),
      weight_entries: [{ id: 'w', weight_kg }],
    }) as never;
  expect(rowsChanged(rows(81.36608426583676), rows(81.3660842658368))).toBe(0);
  expect(rowsChanged(rows(81.4), rows(81.3))).toBe(1);
});

describe('edits made meanwhile', () => {
  /** A phone looking at a file with the weigh-ins `w1` and `w2`; the account has `w1` with another weight. */
  const looking = async () => {
    const source = await phoneOn();
    await put(source, 'weight_entries', weight('w1'));
    await put(source, 'weight_entries', weight('w2'));
    const b = fileOf(source);
    server = new FakeServer<SyncTable>({ now: clock.now, def: MACRO_SYNC });
    const app = await phoneOn();
    await put(app, 'weight_entries', weight('w1', 90));
    await sync(app);
    return { app, shown: review(app.data, b) };
  };

  it.each([
    ['a weigh-in on the web', () => elsewhere('weight_entries', weight('web')), 1],
    [
      'a change on the web to a row the file replaces anyway',
      () => elsewhere('weight_entries', weight('w1', 91)),
      0,
    ],
  ])('%s after looking: nothing is replaced, and the new figures are shown', async (_what, edit, deleted) => {
    const { app, shown } = await looking();
    await edit();
    const outcome = await run(app, shown);
    expect(outcome).toHaveProperty('changed');
    const { changed } = outcome as { changed: Review };
    expect(changed).toMatchObject({ written: 2, deleted });
    expect(ids(app, 'weight_entries')).not.toContain('w2');
    expect(undoCopy(app.data.db)).toBeNull();
    expect(copies()).toEqual([]);
    // Looked at again, it goes ahead, and the undo has the edit.
    await replaced(app, changed);
    expect(ids(app, 'weight_entries')).toEqual(['w1', 'w2']);
    const kept = (await readCopy(undoCopy(app.data.db)!)).tables.weight_entries!;
    expect(kept).toEqual(expect.arrayContaining(changed.here.rows.weight_entries));
  });

  it.each([
    ['an edit', (app: App) => put(app, 'weight_entries', weight('here'))],
    ['a star', (app: App) => toggleFavorite(app.data, 'usda-9')],
  ])('%s here while it syncs: the same', async (_what, edit) => {
    const { app } = await looking();
    reference(app.data, 'usda-9', 'usda');
    const outcome = await run(app, review(app.data, fileOf(app)), {
      finishSync: async () => {
        await sync(app);
        await edit(app);
      },
    });
    expect(outcome).toHaveProperty('changed');
    expect(undoCopy(app.data.db)).toBeNull();
  });

  it('a sync that only brings this phone’s own edits back changes nothing', async () => {
    const { app, shown } = await looking();
    const { version } = readAccount(app.data);
    app.data.changed(['weight_entries']);
    expect(readAccount(app.data).version).not.toBe(version);
    expect(await run(app, shown)).toHaveProperty('rows');
  });

  it('one that arrives after replacing stays, and is told', async () => {
    const { app, shown } = await looking();
    const outcome = (await run(app, shown)) as { rows: Parameters<typeof rowsChanged>[0] };
    await elsewhere('weight_entries', weight('late'));
    await sync(app);
    expect(ids(app, 'weight_entries')).toEqual(['late', 'w1', 'w2']);
    expect(rowsChanged(outcome.rows, readAccount(app.data).rows)).toBe(1);
  });

  it.each([
    ['offline', new Error('offline')],
    ['canceled', new Canceled()],
  ])('%s: nothing changes and nothing is left behind', async (_what, error) => {
    const { app, shown } = await looking();
    const before = all(app);
    await expect(run(app, shown, { finishSync: () => Promise.reject(error) })).rejects.toBe(error);
    expect(all(app)).toEqual(before);
    expect(copies()).toEqual([]);
  });

  it('Cancel is still heard right before replacing', async () => {
    const { app, shown } = await looking();
    const before = all(app);
    const control = new AbortController();
    const run1 = run(app, shown, {
      signal: control.signal,
      onStep: (step) => step === 'replacing' && control.abort(),
    });
    await expect(run1).rejects.toThrow(Canceled);
    expect(all(app)).toEqual(before);
  });

  it('waits for the first full sync', async () => {
    const app = await newApp(server, clock, r);
    const shown = review(app.data, await openFile(fixture('old-app.json.gz'), null, go));
    await expect(run(app, shown, { finishSync: async () => undefined })).rejects.toThrow('still syncing');
    expect(ids(app, 'weight_entries')).toEqual([]);
    expect(copies()).toEqual([]);
  });
});

it('rows the server would refuse aren’t written, and the account keeps its own', async () => {
  const app = await phoneOn();
  await put(app, 'weight_entries', weight('w1', 90));
  await sync(app);
  const b = fileOf(app);
  b.tables.weight_entries = [weight('w1', -4), weight('w2'), { ...weight('w3'), local_date: 'May' }];
  const shown = review(app.data, b);
  expect(shown.replacement.unreadable).toEqual([{ table: 'weight_entries', count: 2 }]);
  await replaced(app, shown);
  expect(
    readAccount(app.data)
      .rows.weight_entries.map((w) => [w.id, w.weight_kg])
      .sort(),
  ).toEqual([
    ['w1', 90],
    ['w2', 80],
  ]);
  expect(await app.store.rejectedCount()).toBe(0);
});

it('says when nothing in the file is the account’s', async () => {
  const app = await phoneOn();
  await put(app, 'weight_entries', weight('w1'));
  const other = await openFile(fixture('old-app.json.gz'), null, go);
  expect(review(app.data, other).unrelated).toBe(true);
  await put(app, 'weight_entries', { ...oldRows.weight_entries![0]!, weight_kg: 70 });
  expect(review(app.data, other).unrelated).toBe(false);
});

it('three years of diary: exported, looked at and replaced', async () => {
  const many = (prefix: string) =>
    Array.from({ length: 16_000 }, (_, i) => {
      const table = i % 15 === 0 ? 'weight_entries' : 'log_entries';
      return { table, op: 'upsert', row: sampleRow(table, { id: `${prefix}-${i}` }) } as const;
    });
  const app = await phoneOn();
  await app.data.write(many('a'));
  const took: string[] = [];
  const time = async <T>(what: string, work: () => T | Promise<T>): Promise<T> => {
    const from = performance.now();
    const value = await work();
    took.push(`${what} ${Math.round(performance.now() - from)} ms`);
    return value;
  };
  const b = await time('make', () => fileOf(app));
  const bytes = await time('pack', () => packFile(b, null, steps()));
  await app.data.write(
    readAccount(app.data).rows.log_entries.map((e) => ({
      table: 'log_entries',
      op: 'delete',
      id: String(e.id),
    })),
  );
  await app.data.write(many('b').slice(0, 5000));
  const opened = await time('open', () => openFile(bytes, null, steps()));
  const shown = await time('look', () => review(app.data, opened));
  expect(shown).toMatchObject({ written: 14_933, deleted: 5000 });
  const outcome = await time('replace, with the copy', () =>
    run(app, shown, { finishSync: async () => undefined }),
  );
  expect(outcome).toHaveProperty('rows');
  expect(review(app.data, opened)).toMatchObject({ nothing: true });
  // eslint-disable-next-line no-console -- how long it takes is worth seeing
  console.info(`16,000 rows (${Math.round(bytes.length / 1000)} kB): ${took.join(', ')}`);
}, 60_000);

it.each([1, 2, 3, 4, 5, 6])(
  'two phones and the old app end up the same, whenever one imports (seed %i)',
  async (seed) => {
    r = rng(seed);
    const [a, b] = [await phoneOn(), await phoneOn()];
    const old = new OldApp(server, () => clock.now() - 2500);
    const table = () => r.pick(['log_entries', 'foods', 'weight_entries', 'targets'] as const);
    const edit = async (app: App, step: number) => {
      const t = table();
      const have = readAccount(app.data).rows[t];
      if (have.length > 0 && r.next() < 0.5) {
        const row = r.pick(have);
        if (r.next() < 0.4) await app.data.write([{ table: t, op: 'delete', id: idOf(t, row) }]);
        else
          await put(app, t, {
            ...row,
            ...(t === 'weight_entries' ? { weight_kg: 50 + step } : { protein_g: step }),
          });
      } else await put(app, t, sampleRow(t, {}, r.uuid));
    };
    let file: backup.Backup | null = null;
    let imports = 0;
    let stopped = 0;
    for (let step = 0; step < 90; step++) {
      clock.t += 1 + r.int(1500);
      const app = r.pick([a, b]);
      const roll = r.next();
      if (roll < 0.45) await edit(app, step);
      else if (roll < 0.6) {
        const t = table();
        const have = old.list(t);
        if (have.length > 0 && r.next() < 0.3) old.remove(t, idOf(t, r.pick(have)));
        else old.put(t, sampleRow(t, {}, r.uuid));
      } else if (roll < 0.7) await old.sync();
      else if (roll < 0.85) await sync(app);
      else if (file === null || roll < 0.9)
        file = await openFile(await packFile(fileOf(app), null, go), null, go);
      else {
        const shown = review(app.data, file);
        if (r.next() < 0.4) await old.sync(); // its edits may come in between
        const outcome = await run(app, shown);
        if ('changed' in outcome) stopped++;
        else {
          imports++;
          expect(rowsChanged(outcome.rows, readAccount(app.data).rows)).toBe(0);
          expect(review(app.data, file)).toMatchObject({ nothing: true });
        }
      }
    }
    // The last import, with nobody else at it: the file is the account, everywhere.
    for (let i = 0; i < 2; i++) {
      await sync(a);
      await old.sync();
      await sync(b);
    }
    const last = review(a.data, file ?? fileOf(b));
    if (!last.nothing) await replaced(a, last);
    for (let i = 0; i < 2; i++) {
      await sync(b);
      expect(await old.sync()).toBe(true);
      await sync(a);
    }
    expect(review(b.data, last.file)).toMatchObject({ written: 0, deleted: 0 });
    expect(inAccount(a)).toEqual(truth());
    expect(inAccount(b)).toEqual(truth());
    expect(Object.fromEntries([...old.rows].map(([key, v]) => [key, v.row]))).toEqual(
      Object.fromEntries(
        Object.entries(truth()).map(([key, row]) => [key, known(key.split('/')[0] as SyncTable, row)]),
      ),
    );
    expect(imports + stopped).toBeGreaterThan(0);
  },
  30_000,
);
