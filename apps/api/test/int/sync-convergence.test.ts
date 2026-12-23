import { randomUUID } from 'node:crypto';
import {
  FITNESS_SYNC_SCHEMA,
  SYNC_SCHEMA,
  type FitnessTable,
  type SyncChange,
  type SyncPullResponse,
  type SyncPushResponse,
  type SyncRowState,
} from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { fitSampleRow } from '../fixtures/fitness-rows.js';
import { asOldApp, sampleRow } from '../fixtures/sync-rows.js';
import { bearer, createUser, session, testApp } from './helpers.js';

/*
 * Property-style check of the sync protocol: devices on one account make
 * random edits (some to the same rows), and push and pull in random order with
 * skewed clocks. Once everyone has synced, every device must hold exactly the
 * server's rows, and no row that nobody deleted may be missing.
 *
 * Replica models the client the app will implement (plan-11 S4): an outbox of
 * pending changes, pulls that never overwrite a row with a pending change, and
 * applying the `current` row the server returns for stale or replayed changes.
 */

let app: FastifyInstance;
/** Across all seeds, so the run proves it hit the interesting cases. */
const seen = { stale: 0, duplicate: 0, skippedPending: 0, undo: 0, oldAppEdits: 0 };
beforeAll(async () => {
  app = await testApp();
});

/** Small seeded PRNG (mulberry32) so a failing seed can be replayed. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
  };
}

type Row = Record<string, unknown>;
type Table = string;
const k = (table: Table, id: string) => `${table}/${id}`;

/** Which sync domain a replica speaks. */
interface Domain {
  name: string;
  schema: number;
  keyColumn: (table: Table) => 'id' | 'key';
}
const MACRO: Domain = {
  name: 'macro',
  schema: SYNC_SCHEMA.max,
  keyColumn: (t) => (t === 'app_meta' ? 'key' : 'id'),
};
const FITNESS: Domain = { name: 'fitness', schema: FITNESS_SYNC_SCHEMA.max, keyColumn: () => 'id' };

class Replica {
  rows = new Map<string, { table: Table; id: string; row: Row }>();
  /** Recently deleted rows, so an undo can re-create them. */
  trash = new Map<string, { table: Table; id: string; row: Row }>();
  outbox: SyncChange<Table>[] = [];
  /** Rows this device ever edited. */
  edited = new Set<string>();
  cursor = 0;

  constructor(
    readonly name: string,
    private readonly headers: Record<string, string>,
    /** This phone's clock error (ms), after its offset correction. */
    private readonly skew: number,
    private readonly domain: Domain = MACRO,
    /** What this app keeps of a row: an older one drops the columns it doesn't know, and sends rows without them. */
    readonly keep: (row: Row) => Row = (row) => row,
  ) {}

  private now = () => new Date(Date.now() + this.skew).toISOString();

  private record(table: Table, id: string, op: SyncChange['op'], row?: Row) {
    this.outbox.push({
      change_id: randomUUID(),
      table,
      id,
      op,
      changed_at: this.now(),
      ...(row ? { row } : {}),
    });
  }

  insert(table: Table, full: Row) {
    const row = this.keep(full);
    const id = String(row[this.domain.keyColumn(table)]);
    const op = this.rows.has(k(table, id)) ? 'update' : 'insert';
    this.rows.set(k(table, id), { table, id, row });
    this.trash.delete(k(table, id));
    this.record(table, id, op, row);
  }

  update(key: string, patch: Row) {
    const r = this.rows.get(key)!;
    this.edited.add(key);
    r.row = { ...r.row, ...patch };
    this.record(r.table, r.id, 'update', r.row);
  }

  delete(key: string) {
    const r = this.rows.get(key)!;
    this.rows.delete(key);
    this.trash.set(key, r);
    this.record(r.table, r.id, 'delete');
  }

  private pending(table: Table, id: string) {
    return this.outbox.some((c) => c.table === table && c.id === id);
  }

  private apply(state: SyncRowState<Table>) {
    if (this.pending(state.table, state.id)) {
      seen.skippedPending++;
      return;
    }
    const key = k(state.table, state.id);
    if (state.deleted) this.rows.delete(key);
    else this.rows.set(key, { table: state.table, id: state.id, row: this.keep(state.row!) });
  }

  lastBatch: SyncChange<Table>[] | null = null;

  async push(retry?: SyncChange<Table>[]) {
    if (!retry && this.outbox.length === 0) return;
    const batch = retry ?? this.outbox.slice(0, 50);
    this.lastBatch = batch;
    const res = await app.inject({
      method: 'POST',
      url: `/${this.domain.name}/v1/sync/push`,
      headers: this.headers,
      payload: { schema_version: this.domain.schema, client_now: this.now(), changes: batch },
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json<SyncPushResponse<Table>>();
    const sent = new Set(batch.map((c) => c.change_id));
    this.outbox = this.outbox.filter((c) => !sent.has(c.change_id));
    for (const r of body.results) {
      expect(r.result, JSON.stringify(r)).not.toBe('rejected');
      if (r.result === 'stale') seen.stale++;
      if (r.duplicate) seen.duplicate++;
      if (r.current) this.apply(r.current);
    }
  }

  async pull() {
    for (;;) {
      const res = await app.inject({
        url: `/${this.domain.name}/v1/sync/pull?since=${this.cursor}&limit=20`,
        headers: this.headers,
      });
      expect(res.statusCode, res.body).toBe(200);
      const page = res.json<SyncPullResponse<Table>>();
      page.changes.forEach((c) => this.apply(c));
      this.cursor = page.next;
      if (!page.has_more) return;
    }
  }

  snapshot() {
    return Object.fromEntries(
      [...this.rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, r]) => [key, r.row]),
    );
  }
}

async function run(seed: number, steps: number, opts: { oldApp?: boolean } = {}) {
  const r = rng(seed);
  const user = await createUser();
  const replicas = await Promise.all(
    ['phone', 'tablet', 'old phone'].map(async (name, i) => {
      const s = await session(app, user, name);
      // Clocks within a few seconds of each other after offset correction.
      return new Replica(
        name,
        bearer(s.access_token),
        (i - 1) * r.int(3000),
        MACRO,
        opts.oldApp && name === 'old phone' ? asOldApp : undefined,
      );
    }),
  );
  const created = new Set<string>();
  const everDeleted = new Set<string>();
  /** Foods made with nutrients, which nothing in the run takes away. */
  const nutritious = new Map<string, unknown>();

  for (let step = 0; step < steps; step++) {
    const d = r.pick(replicas);
    const keys = [...d.rows.keys()];
    const roll = r.next();
    if (roll < 0.2 || keys.length === 0) {
      const table = r.pick(['log_entries', 'weight_entries', 'foods'] as const);
      const row = sampleRow(table);
      created.add(k(table, String(row.id)));
      d.insert(table, row);
      const { nutrients } = d.keep(row);
      if (nutrients != null) nutritious.set(k(table, String(row.id)), nutrients);
    } else if (roll < 0.3) {
      // A per-person setting every device edits: frequent conflicts.
      d.insert('app_meta', {
        key: r.pick(['partial_days', 'food_regions'] as const),
        value: `${d.name}#${step}`,
      });
    } else if (roll < 0.5) {
      d.update(r.pick(keys), { created_at: new Date(Date.now() - step).toISOString() });
    } else if (roll < 0.58) {
      const key = r.pick(keys);
      if (!key.startsWith('app_meta/')) {
        everDeleted.add(key);
        d.delete(key);
      }
    } else if (roll < 0.62 && d.trash.size > 0) {
      const [, gone] = r.pick([...d.trash.entries()]);
      seen.undo++;
      d.insert(gone.table, gone.row);
    } else if (roll < 0.8) {
      await d.push();
    } else if (roll < 0.82 && d.lastBatch) {
      // The reply was lost: the same changes go again.
      await d.push(d.lastBatch);
    } else {
      await d.pull();
    }
  }

  // Everyone syncs until their outboxes are empty, then catches up.
  for (const d of replicas) while (d.outbox.length) await d.push();
  for (const d of replicas) await d.pull();

  const observer = new Replica('observer', bearer((await session(app, user, 'observer')).access_token), 0);
  await observer.pull();
  const server = observer.snapshot();
  for (const d of replicas) {
    const expected = Object.fromEntries(Object.entries(server).map(([key, row]) => [key, d.keep(row)]));
    expect(d.snapshot(), `${d.name} (seed ${seed})`).toStrictEqual(expected);
  }

  // No app wiped a column, whichever one edited the food last.
  for (const [key, nutrients] of nutritious) {
    if (!server[key]) continue;
    if (opts.oldApp && replicas[2]!.edited.has(key)) seen.oldAppEdits++;
    expect(server[key], `${key} (seed ${seed})`).toMatchObject({ nutrients });
  }

  // No silent wipes: every row that nobody deleted is still there.
  for (const key of created) {
    if (!everDeleted.has(key)) expect(server, `${key} (seed ${seed})`).toHaveProperty([key]);
  }
  return Object.keys(server).length;
}

describe('sync convergence', () => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  it.each(seeds)(
    'devices converge (seed %i)',
    async (seed) => {
      expect(await run(seed, 120)).toBeGreaterThan(0);
    },
    60_000,
  );

  it.each([21, 22, 23, 24, 25, 26, 27, 28])(
    'devices converge beside an app that predates archived and nutrients (seed %i)',
    async (seed) => {
      expect(await run(seed, 120, { oldApp: true })).toBeGreaterThan(0);
    },
    60_000,
  );

  it('exercised the old app editing foods that have nutrients', () => {
    expect(seen.oldAppEdits).toBeGreaterThan(0);
  });

  it('exercised conflicts, retries and undo', () => {
    expect(seen.stale).toBeGreaterThan(0);
    expect(seen.duplicate).toBeGreaterThan(0);
    expect(seen.skippedPending).toBeGreaterThan(0);
    expect(seen.undo).toBeGreaterThan(0);
  });
});

/*
 * The same check for the fitness domain, with nested rows: workouts, their
 * exercises and those exercises' sets (parent ids in the child rows, no
 * foreign keys), created, edited and deleted on three devices. Deleting a
 * parent deletes its children on that device, as the app does; another
 * device may still add a child to it before it hears of the delete.
 */
const fitSeen = { stale: 0, duplicate: 0, skippedPending: 0, undo: 0, sets: 0, parentDeletes: 0 };

const CHILD: Record<string, [table: string, parentColumn: string] | undefined> = {
  fit_workouts: ['fit_workout_exercises', 'workout_id'],
  fit_workout_exercises: ['fit_workout_sets', 'workout_exercise_id'],
};

function fitPatch(table: Table, name: string, step: number): Row {
  switch (table) {
    case 'fit_workouts':
      return { notes: `${name}#${step}`, ended_at: new Date(Date.now() - step).toISOString() };
    case 'fit_workout_exercises':
      return { notes: `${name}#${step}`, position: step };
    case 'fit_workout_sets':
      return { reps: step % 30, weight_kg: 20 + step / 4, rpe: [7, 8, 8.5, 9.5][step % 4] };
    default:
      return { default_rest_seconds: step };
  }
}

async function runFitness(seed: number, steps: number) {
  const r = rng(seed);
  const user = await createUser();
  const replicas = await Promise.all(
    ['phone', 'tablet', 'old phone'].map(async (name, i) => {
      const s = await session(app, user, name);
      return new Replica(name, bearer(s.access_token), (i - 1) * r.int(3000), FITNESS);
    }),
  );
  const created = new Set<string>();
  const everDeleted = new Set<string>();
  const counted = { ...seen };

  const of = (d: Replica, table: Table) => [...d.rows.entries()].filter(([, v]) => v.table === table);
  const add = (d: Replica, table: FitnessTable, overrides: Row = {}) => {
    const row = fitSampleRow(table, overrides);
    created.add(k(table, String(row.id)));
    d.insert(table, row);
  };
  /** A row and everything under it, deepest first. */
  const subtree = (d: Replica, key: string): string[] => {
    const { table, id } = d.rows.get(key)!;
    const child = CHILD[table];
    if (!child) return [key];
    const [childTable, column] = child;
    const kids = of(d, childTable).filter(([, v]) => v.row[column] === id);
    return [...kids.flatMap(([kk]) => subtree(d, kk)), key];
  };

  for (let step = 0; step < steps; step++) {
    const d = r.pick(replicas);
    const workouts = of(d, 'fit_workouts');
    const exercises = of(d, 'fit_workout_exercises');
    const keys = [...d.rows.keys()].filter((key) => !key.startsWith('fit_settings/'));
    const roll = r.next();
    if (roll < 0.12 || workouts.length === 0) {
      add(d, 'fit_workouts', { title: `${d.name} ${step}` });
    } else if (roll < 0.24) {
      const [, w] = r.pick(workouts);
      add(d, 'fit_workout_exercises', { workout_id: w.id, position: step });
    } else if (roll < 0.36 && exercises.length > 0) {
      const [, x] = r.pick(exercises);
      fitSeen.sets++;
      add(d, 'fit_workout_sets', { workout_exercise_id: x.id, position: step, reps: step % 12 });
    } else if (roll < 0.42) {
      // One settings row per account that every device edits: frequent conflicts.
      d.insert('fit_settings', fitSampleRow('fit_settings', { default_rest_seconds: step }));
    } else if (roll < 0.58) {
      const key = r.pick([...d.rows.keys()]);
      d.update(key, fitPatch(d.rows.get(key)!.table, d.name, step));
    } else if (roll < 0.64 && keys.length > 0) {
      const doomed = subtree(d, r.pick(keys));
      if (doomed.length > 1) fitSeen.parentDeletes++;
      for (const key of doomed) {
        everDeleted.add(key);
        d.delete(key);
      }
    } else if (roll < 0.68 && d.trash.size > 0) {
      const [, gone] = r.pick([...d.trash.entries()]);
      seen.undo++;
      d.insert(gone.table, gone.row);
    } else if (roll < 0.84) {
      await d.push();
    } else if (roll < 0.86 && d.lastBatch) {
      await d.push(d.lastBatch);
    } else {
      await d.pull();
    }
  }

  for (const d of replicas) while (d.outbox.length) await d.push();
  for (const d of replicas) await d.pull();

  const observer = new Replica(
    'observer',
    bearer((await session(app, user, 'observer')).access_token),
    0,
    FITNESS,
  );
  await observer.pull();
  const server = observer.snapshot();
  for (const d of replicas) expect(d.snapshot(), `${d.name} (seed ${seed})`).toStrictEqual(server);
  for (const key of created) {
    if (!everDeleted.has(key)) expect(server, `${key} (seed ${seed})`).toHaveProperty([key]);
  }

  // The macro domain saw none of it.
  const macro = new Replica('macro observer', bearer((await session(app, user, 'macro')).access_token), 0);
  await macro.pull();
  expect(macro.snapshot()).toStrictEqual({});

  for (const c of ['stale', 'duplicate', 'skippedPending', 'undo'] as const)
    fitSeen[c] += seen[c] - counted[c];
  return Object.keys(server).length;
}

describe('fitness sync convergence', () => {
  const seeds = [11, 12, 13, 14, 15, 16];
  it.each(seeds)(
    'devices converge with nested rows (seed %i)',
    async (seed) => {
      expect(await runFitness(seed, 150)).toBeGreaterThan(0);
    },
    60_000,
  );

  it('exercised conflicts, retries, undo, sets and parent deletes', () => {
    expect(fitSeen.stale).toBeGreaterThan(0);
    expect(fitSeen.duplicate).toBeGreaterThan(0);
    expect(fitSeen.skippedPending).toBeGreaterThan(0);
    expect(fitSeen.undo).toBeGreaterThan(0);
    expect(fitSeen.sets).toBeGreaterThan(0);
    expect(fitSeen.parentDeletes).toBeGreaterThan(0);
  });
});
