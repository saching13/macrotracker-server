import { randomUUID } from 'node:crypto';
import {
  SqliteStore,
  SyncEngine,
  SyncHttpError,
  SyncNetworkError,
  type OutboxEntry,
  type PushResult,
  type RowState,
  type SyncDb,
  type WireRow,
} from '@macrotracker/mobile-core/sync';
import { FakeServer, FakeTransport, type Fault } from '@macrotracker/mobile-core/test/fake-server';
import { rng } from '@macrotracker/mobile-core/test/rng';
import { ManualClock } from '@macrotracker/mobile-core/test/timers';
import { MACRO_SYNC, syncKeyColumn, syncRowSchemas, type SyncTable } from '@macrotracker/shared';
import {
  archiveFood,
  deleteEntry,
  logFoods,
  restoreEntry,
  saveFood,
  updateEntry,
} from '../../src/data/actions';
import { diaryDay } from '../../src/data/diary';
import { foodById, myFoods } from '../../src/data/foods';
import { MacroData } from '../../src/data/macro-data';
import { pickFood, pickQuick } from '../../src/data/pick';
import type { DeletedEntry } from '../../src/data/types';
import { LOCAL_SCHEMA_VERSION, macroDomain } from '../../src/sync/domain';
import { testDb } from '../../test/db';
import { sampleRow } from '../../test/rows';

/*
 * One account in two apps at once: this one, through its own data layer and
 * the real sync engine, and the current (Flutter) app, which keeps whole rows
 * of schema 11 without the columns added since (`archived`, `nutrients`).
 * Both edit offline, lose replies and meet server errors, and end up the
 * same; and nothing the old app does wipes a column it doesn't know.
 *
 * Both speak the macro domain's protocol. `/v1/sync`, the old app's address,
 * is the same service on the server (its own convergence test covers that).
 */

const TABLES = ['foods', 'food_servings', 'log_entries', 'app_meta'] as const satisfies readonly SyncTable[];
type Table = (typeof TABLES)[number];
const NEWER: Partial<Record<SyncTable, readonly string[]>> = {
  foods: ['archived', 'nutrients'],
  recipes: ['archived'],
};
const idOf = (table: SyncTable, row: WireRow) => String(row[syncKeyColumn(table)]);

/** A row as the old app stores it: only the columns of its schema. */
const known = (table: SyncTable, row: WireRow): WireRow =>
  Object.fromEntries(Object.entries(row).filter(([c]) => !NEWER[table]?.includes(c)));

/** The current app's sync: rows in maps, one pending change per row, whole rows sent. */
class OldApp {
  readonly rows = new Map<string, { table: SyncTable; row: WireRow }>();
  private readonly pending = new Map<string, OutboxEntry<SyncTable>>();
  private readonly revs = new Map<string, number>();
  readonly transport: FakeTransport<SyncTable>;
  private cursor = 0;
  private lastStamp = 0;

  constructor(
    server: FakeServer<SyncTable>,
    private readonly now: () => number,
  ) {
    this.transport = new FakeTransport(server);
  }

  list(table: SyncTable): WireRow[] {
    return [...this.rows.values()].filter((r) => r.table === table).map((r) => r.row);
  }

  private queue(table: SyncTable, id: string, op: 'insert' | 'update' | 'delete', row?: WireRow) {
    const key = `${table}/${id}`;
    const before = this.pending.get(key);
    this.pending.delete(key);
    this.lastStamp = Math.max(this.now(), this.lastStamp + 1);
    this.pending.set(key, {
      change_id: randomUUID(),
      table,
      id,
      op: before?.op === 'insert' && op === 'update' ? 'insert' : op,
      changed_at: new Date(this.lastStamp).toISOString(),
      ...(row ? { row } : {}),
      base_rev: this.revs.get(key) ?? null,
    });
  }

  put(table: SyncTable, row: WireRow): void {
    const id = idOf(table, row);
    const key = `${table}/${id}`;
    const op = this.rows.has(key) ? 'update' : 'insert';
    const mine = known(table, row);
    this.rows.set(key, { table, row: mine });
    this.queue(table, id, op, mine);
  }

  remove(table: SyncTable, id: string): void {
    this.rows.delete(`${table}/${id}`);
    this.queue(table, id, 'delete');
  }

  private apply(s: RowState<SyncTable>): void {
    const key = `${s.table}/${s.id}`;
    if (this.pending.has(key)) return;
    if (s.row && !s.deleted) this.rows.set(key, { table: s.table, row: known(s.table, s.row) });
    else this.rows.delete(key);
    this.revs.set(key, s.rev);
  }

  /** False when it was cut short; what's pending stays for next time. */
  async sync(): Promise<boolean> {
    try {
      await this.transport.status();
      while (this.pending.size > 0) {
        const sent = [...this.pending.values()].slice(0, 20);
        const { results } = await this.transport.push({
          schema_version: 11,
          client_now: new Date(this.now()).toISOString(),
          changes: sent.map(({ base_rev: _, ...change }) => change),
        });
        for (const r of results) this.settle(sent, r);
      }
      for (let more = true; more;) {
        const page = await this.transport.pull(this.cursor, 50);
        for (const s of page.changes) this.apply(s);
        this.cursor = page.next;
        more = page.has_more;
      }
      return true;
    } catch (e) {
      if (e instanceof SyncNetworkError || e instanceof SyncHttpError) return false;
      throw e;
    }
  }

  private settle(sent: OutboxEntry<SyncTable>[], r: PushResult<SyncTable>): void {
    const e = sent.find((c) => c.change_id === r.change_id)!;
    const key = `${e.table}/${e.id}`;
    // Edited again while it was on the way: the newer change stays pending.
    if (this.pending.get(key)?.change_id === e.change_id) this.pending.delete(key);
    expect([r.result, r.error]).not.toContain('rejected');
    if (r.current) this.apply(r.current);
  }
}

/** This app, without its screens. */
async function newApp(server: FakeServer<SyncTable>, clock: ManualClock, r: ReturnType<typeof rng>) {
  const db = await testDb();
  const store = new SqliteStore(db as SyncDb, macroDomain, { uuid: randomUUID, now: clock.now });
  const transport = new FakeTransport(server);
  const engine = new SyncEngine({
    store,
    transport,
    schemaVersion: LOCAL_SCHEMA_VERSION,
    now: clock.now,
    timers: clock,
    random: r.next,
  });
  const data = new MacroData({
    db: db as SyncDb,
    store,
    uuid: r.uuid,
    now: () => new Date(clock.now()),
    write: (w) => store.write(w),
  });
  return { store, transport, engine, data };
}

/** The server's rows with a column nobody has sent read as null, as this app stores it. */
function whole(rows: Record<string, WireRow>): Record<string, WireRow> {
  return Object.fromEntries(
    Object.entries(rows).map(([key, row]) => {
      const table = key.slice(0, key.indexOf('/')) as SyncTable;
      const all = Object.keys(syncRowSchemas[table].shape);
      return [key, Object.fromEntries(all.map((c) => [c, row[c] ?? null]))];
    }),
  );
}

const seen = { offline: 0, lostReplies: 0, serverErrors: 0, archived: 0, nutrients: 0, undone: 0, stale: 0 };
const DAY = '2026-12-01';

async function run(seed: number, steps: number) {
  const r = rng(seed);
  const clock = new ManualClock();
  const server = new FakeServer<SyncTable>({ now: clock.now, def: MACRO_SYNC });
  const mine = await newApp(server, clock, r);
  const old = new OldApp(server, () => clock.now() - 2500);
  const offline = { mine: false, old: false };
  /** What this app gave each food that the old one can't know: its nutrients, and the step it was hidden at. */
  const nutrients = new Map<string, string>();
  const hidden = new Map<string, number>();
  const oldWrote = new Map<string, number>(); // food → the step of the old app's last edit
  const deletedByOld = new Set<string>();
  let trash: DeletedEntry | null = null;

  const fault = (who: 'mine' | 'old') => (): Fault => {
    if (offline[who]) {
      seen.offline++;
      return 'offline';
    }
    const x = r.next();
    if (x < 0.06) {
      seen.lostReplies++;
      return 'lost-reply';
    }
    if (x < 0.09) {
      seen.serverErrors++;
      return 'server-error';
    }
    return 'ok';
  };
  mine.transport.fault = fault('mine');
  old.transport.fault = fault('old');

  async function editMine(step: number) {
    const { data } = mine;
    const foods = myFoods(data);
    const entries = diaryDay(data, DAY).entries;
    const roll = r.next();
    if (roll < 0.25 || foods.length === 0) {
      const id = await saveFood(data, {
        name: `New ${step}`,
        serving_qty: 100,
        serving_unit: 'g',
        kcal_per_serving: step,
        protein_g: 1,
        carb_g: 2,
        fat_g: 3,
        nutrients: { iron: step },
        servings: [{ label: 'cup', base_amount: 50 + step }],
      });
      nutrients.set(id, JSON.stringify({ iron: step }));
    } else if (roll < 0.35) {
      const { id } = r.pick(foods);
      await archiveFood(data, id);
      hidden.set(id, step);
    } else if (roll < 0.65) {
      const food = foodById(data, r.pick(foods).id)!;
      const cup = { label: 'cup', base_amount: 80, named: true };
      await logFoods(
        data,
        [
          pickFood(food, cup, 1 + (step % 3)),
          pickQuick({ kcal: step + 1, protein_g: 0, carb_g: 0, fat_g: 0 }),
        ],
        { date: DAY, time: '08:15' },
      );
    } else if (roll < 0.85 && entries.length > 0) {
      const e = r.pick(entries);
      await updateEntry(
        data,
        e.id,
        r.next() < 0.5 || e.kind === 'quick' ? { time: `1${step % 10}:30` } : { amount: 1 + (step % 5) },
      );
    } else if (trash) {
      await restoreEntry(data, trash);
      seen.undone++;
      trash = null;
    } else if (entries.length > 0) {
      trash = await deleteEntry(data, r.pick(entries).id);
    }
  }

  function editOld(step: number) {
    const roll = r.next();
    const table: Table = r.pick(TABLES);
    const rows = old.list(table);
    if (table === 'app_meta') {
      old.put('app_meta', { key: 'partial_days', value: JSON.stringify([`2026-12-${10 + (step % 20)}`]) });
    } else if (roll < 0.4 || rows.length === 0) {
      old.put(table, sampleRow(table, { ...(table === 'foods' ? { name: `Old ${step}` } : {}) }, r.uuid));
    } else if (roll < 0.85) {
      const row = r.pick(rows);
      if (table === 'foods') oldWrote.set(idOf(table, row), step);
      old.put(
        table,
        table === 'foods'
          ? { ...row, name: `Renamed ${step}`, is_favorite: step % 2 }
          : table === 'log_entries'
            ? { ...row, kcal: step }
            : { ...row, base_amount: step + 1 },
      );
    } else {
      const id = idOf(table, r.pick(rows));
      if (table === 'foods') deletedByOld.add(id);
      old.remove(table, id);
    }
  }

  for (let step = 0; step < steps; step++) {
    clock.t += 1 + r.int(1500);
    const roll = r.next();
    if (roll < 0.03) offline.mine = !offline.mine;
    else if (roll < 0.06) offline.old = !offline.old;
    else if (roll < 0.45) await editMine(step);
    else if (roll < 0.75) editOld(step);
    else if (roll < 0.88) await mine.engine.sync();
    else await old.sync();
  }

  mine.transport.fault = old.transport.fault = () => 'ok';
  for (let i = 0; i < 4; i++) {
    clock.t += 60_000;
    await mine.engine.sync();
    expect(await old.sync()).toBe(true);
  }
  expect(mine.engine.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });

  const truth = server.snapshot() as Record<string, WireRow>;
  const here: Record<string, WireRow> = {};
  for (const table of MACRO_SYNC.tables) {
    for (const row of await mine.store.rows(table)) here[`${table}/${idOf(table, row)}`] = row;
  }
  expect(here).toEqual(whole(truth));
  expect(Object.fromEntries([...old.rows].map(([k, v]) => [k, v.row]))).toEqual(
    Object.fromEntries(
      Object.entries(truth).map(([k, row]) => [k, known(k.slice(0, k.indexOf('/')) as SyncTable, row)]),
    ),
  );

  // The old app rewrote whole foods it doesn't fully know, and their newer columns are still there.
  for (const [id, text] of nutrients) {
    const row = truth[`foods/${id}`];
    if (!row) {
      expect(deletedByOld).toContain(id);
      continue;
    }
    expect([id, row.nutrients]).toEqual([id, text]);
    if (String(row.name).startsWith('Renamed')) seen.nutrients++;
  }
  // A food hidden here stays hidden, unless the old app edited it after that,
  // before it had heard: rows are whole, and the last edit wins.
  for (const [id, step] of hidden) {
    const row = truth[`foods/${id}`];
    if (row?.archived === 1) seen.archived++;
    else if (row) expect([id, (oldWrote.get(id) ?? -1) > step]).toEqual([id, true]);
  }
  seen.stale += server.results.stale;
  return Object.keys(truth).length;
}

it.each([1, 2, 3, 4, 5, 6, 7, 8])('the two apps end up the same (seed %i)', async (seed) => {
  expect(await run(seed, 200)).toBeGreaterThan(0);
});

it('went through offline edits, lost replies, conflicts and rows the old app rewrote', () => {
  for (const [what, n] of Object.entries(seen)) expect([what, n > 0]).toEqual([what, true]);
});
