import type { FitnessTable } from '@macrotracker/shared';
import { device, type Device } from '../../test/device';
import { FakeServer, type Fault } from '../../test/fake-server';
import { rng, sampleRow } from '../../test/rows';
import { ManualClock } from '../../test/timers';

/*
 * The M1 exit criterion, against the fake server: three phones on one
 * account edit nested rows (workouts → exercises → sets, plus the one
 * settings row everyone edits), go offline for stretches, lose replies, hit
 * 503s, and keep editing while a request is in flight. Once everyone is back
 * online and has synced, every phone holds exactly the server's rows, and no
 * row that nobody deleted is missing.
 *
 * The engine and its SQLite store are the real ones (sql.js in place of
 * expo-sqlite); the server is test/fake-server.ts. The same idea, against the
 * real server, is apps/api/test/int/sync-convergence.test.ts (its Replica is
 * this engine's reference model).
 */

type Row = Record<string, unknown>;
const k = (table: string, id: string) => `${table}/${id}`;

const CHILD: Partial<Record<FitnessTable, [FitnessTable, string]>> = {
  fit_workouts: ['fit_workout_exercises', 'workout_id'],
  fit_workout_exercises: ['fit_workout_sets', 'workout_exercise_id'],
};
const EDITED: FitnessTable[] = ['fit_workouts', 'fit_workout_exercises', 'fit_workout_sets', 'fit_settings'];

function patch(table: FitnessTable, name: string, step: number): Row {
  switch (table) {
    case 'fit_workouts':
      return { notes: `${name}#${step}`, ended_at: new Date(Date.UTC(2026, 11, 1, 9) + step).toISOString() };
    case 'fit_workout_exercises':
      return { notes: `${name}#${step}`, position: step };
    case 'fit_workout_sets':
      return { reps: step % 30, weight_kg: 20 + step / 4, rpe: [7, 8, 8.5, 9.5][step % 4] };
    default:
      return { default_rest_seconds: step, modules: { [name.replace(/\W/g, '_')]: step % 2 === 0 } };
  }
}

/** Across all seeds, so the run proves it hit the interesting cases. */
const seen = {
  stale: 0,
  duplicate: 0,
  skippedPending: 0,
  undo: 0,
  parentDeletes: 0,
  midFlightEdits: 0,
  concurrentSyncs: 0,
  offline: 0,
  lostReplies: 0,
  serverErrors: 0,
};

interface Phone {
  name: string;
  d: Device;
  offline: boolean;
  trash: Map<string, { table: FitnessTable; row: Row }>;
}

async function run(seed: number, steps: number) {
  const r = rng(seed);
  const clock = new ManualClock();
  const server = new FakeServer({ now: clock.now });
  const created = new Set<string>();
  const everDeleted = new Set<string>();
  /**
   * Each row's winning write: the one with the newest `changed_at` stamp (the
   * server's rule; stamps only go forward on a phone). Null on a tie, which
   * the server breaks by arrival order.
   */
  const winner = new Map<string, { row: Row; stamp: number } | null>();

  const phones: Phone[] = [];
  for (const [i, name] of ['phone', 'tablet', 'old phone'].entries()) {
    // Clocks a few seconds apart; the first status call measures the offset.
    const d = await device(server, { clock, skewMs: (i - 1) * r.int(3000), random: r.next });
    phones.push({ name, d, offline: false, trash: new Map() });
  }

  const rowsOf = async (p: Phone, table: FitnessTable) => p.d.store.rows(table);
  const upsert = async (p: Phone, table: FitnessTable, row: Row) => {
    const key = k(table, String(row.id));
    p.trash.delete(key);
    await p.d.store.write([{ table, op: 'upsert', row }]);
    const { lastChangeMs: stamp } = await p.d.store.meta();
    const best = winner.get(key);
    if (best === undefined || (best !== null && stamp > best.stamp)) winner.set(key, { row, stamp });
    else if (best !== null && stamp === best.stamp) winner.set(key, null);
  };
  const add = async (p: Phone, table: FitnessTable, overrides: Row = {}) => {
    const row = sampleRow(table, overrides, r.uuid);
    created.add(k(table, String(row.id)));
    await upsert(p, table, row);
  };
  /** A row and everything under it, deepest first. */
  const subtree = async (p: Phone, table: FitnessTable, id: string): Promise<[FitnessTable, Row][]> => {
    const self = (await rowsOf(p, table)).find((x) => x.id === id)!;
    const child = CHILD[table];
    if (!child) return [[table, self]];
    const [childTable, column] = child;
    const kids = (await rowsOf(p, childTable)).filter((x) => x[column] === id);
    const below = (await Promise.all(kids.map((x) => subtree(p, childTable, String(x.id))))).flat();
    return [...below, [table, self]];
  };

  async function edit(p: Phone, step: number) {
    const workouts = await rowsOf(p, 'fit_workouts');
    const exercises = await rowsOf(p, 'fit_workout_exercises');
    const roll = r.next();
    if (roll < 0.15 || workouts.length === 0) {
      await add(p, 'fit_workouts', { title: `${p.name} ${step}` });
    } else if (roll < 0.3) {
      await add(p, 'fit_workout_exercises', { workout_id: r.pick(workouts).id, position: step });
    } else if (roll < 0.45 && exercises.length > 0) {
      await add(p, 'fit_workout_sets', { workout_exercise_id: r.pick(exercises).id, position: step });
    } else if (roll < 0.52) {
      // One settings row per account that every phone edits: frequent conflicts.
      await upsert(p, 'fit_settings', sampleRow('fit_settings', patch('fit_settings', p.name, step)));
    } else if (roll < 0.75) {
      const table = r.pick(EDITED);
      const rows = await rowsOf(p, table);
      if (rows.length === 0) return;
      const row = r.pick(rows);
      await upsert(p, table, { ...row, ...patch(table, p.name, step) });
    } else if (roll < 0.87) {
      const table = r.pick(EDITED.slice(0, 3));
      const rows = await rowsOf(p, table);
      if (rows.length === 0) return;
      const doomed = await subtree(p, table, String(r.pick(rows).id));
      if (doomed.length > 1) seen.parentDeletes++;
      // A parent and its children go in one transaction, as the app will do it.
      await p.d.store.write(
        doomed.map(([t, row]) => ({ table: t, op: 'delete' as const, id: String(row.id) })),
      );
      for (const [t, row] of doomed) {
        everDeleted.add(k(t, String(row.id)));
        p.trash.set(k(t, String(row.id)), { table: t, row });
      }
    } else if (p.trash.size > 0) {
      // Undo: the same row again.
      const [, gone] = r.pick([...p.trash.entries()]);
      seen.undo++;
      await upsert(p, gone.table, gone.row);
    }
  }

  let nested = false;
  for (const p of phones) {
    p.d.transport.fault = (): Fault => {
      if (p.offline) {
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
    // While a request is on the wire (served, answer not back yet) the user
    // keeps logging, mostly to rows in the batch on the wire, which must not
    // be dropped when its answer arrives; or another phone edits and syncs.
    p.d.transport.during = async () => {
      clock.t += r.int(400);
      if (r.next() < 0.15) {
        const step = 100_000 + seen.midFlightEdits++;
        const pending = (await p.d.store.outbox(50)).filter(
          (e) => e.op !== 'delete' && EDITED.includes(e.table),
        );
        if (pending.length === 0 || r.next() < 0.3) await edit(p, step);
        else {
          const e = r.pick(pending);
          const row = (await rowsOf(p, e.table)).find((x) => x.id === e.id);
          if (row) await upsert(p, e.table, { ...row, ...patch(e.table, p.name, step) });
        }
      }
      if (r.next() < 0.15 && !nested) {
        nested = true;
        try {
          const q = r.pick(phones.filter((o) => o !== p));
          seen.concurrentSyncs++;
          await edit(q, 200_000 + seen.concurrentSyncs);
          await q.d.engine.sync();
        } finally {
          nested = false;
        }
      }
    };
  }

  for (let step = 0; step < steps; step++) {
    clock.t += 1 + r.int(1500);
    const p = r.pick(phones);
    const roll = r.next();
    if (roll < 0.04) p.offline = !p.offline;
    else if (roll < 0.75) await edit(p, step);
    else await p.d.engine.sync();
  }

  // Everyone back online, syncing until nothing is pending, then once more to hear the others.
  for (const p of phones) {
    p.offline = false;
    p.d.transport.fault = () => 'ok';
    p.d.transport.during = null;
  }
  for (const p of phones) {
    for (let i = 0; i < 10; i++) {
      clock.t += 1000;
      const s = await p.d.engine.sync();
      if (s.phase === 'idle' && s.pending === 0) break;
    }
    expect(p.d.engine.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
  }
  for (const p of phones) await p.d.engine.sync();

  const truth = server.snapshot();
  for (const p of phones) expect(await p.d.snapshot()).toStrictEqual(truth);
  // A phone that joins now gets the same.
  const fresh = await device(server, { clock });
  await fresh.engine.sync();
  expect(await fresh.snapshot()).toStrictEqual(truth);

  // No silent wipes: every row that nobody deleted is still there.
  for (const key of created) if (!everDeleted.has(key)) expect(truth).toHaveProperty([key]);
  // No lost updates: a row nobody deleted holds its winning write.
  for (const [key, w] of winner)
    if (w && !everDeleted.has(key)) expect([key, truth[key]]).toStrictEqual([key, w.row]);

  seen.stale += server.results.stale;
  seen.duplicate += server.results.duplicate;
  for (const p of phones) seen.skippedPending += p.d.store.stats.skippedPending;
  return Object.keys(truth).length;
}

describe('sync convergence (three phones, fake server)', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('phones converge after offline edits (seed %i)', async (seed) => {
    expect(await run(seed, 200)).toBeGreaterThan(0);
  });

  it('exercised conflicts, retries, offline stretches, mid-flight edits, undo and parent deletes', () => {
    for (const [what, n] of Object.entries(seen)) expect([what, n > 0]).toEqual([what, true]);
  });
});
