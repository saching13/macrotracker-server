import { FITNESS_TABLES, type FitnessTable } from '@macrotracker/shared';
import { SyncEngine, type SyncEngineOptions } from '../src/sync/engine';
import { testStore } from './db';
import { FakeTransport, type FakeServer } from './fake-server';
import { ManualClock } from './timers';

/** A phone: its own SQLite, sync engine and connection to the (fake) server, with a skewed clock. */
export async function device(
  server: FakeServer,
  {
    clock = new ManualClock(),
    skewMs = 0,
    ...options
  }: { clock?: ManualClock; skewMs?: number } & Partial<SyncEngineOptions> = {},
) {
  const now = () => clock.now() + skewMs;
  const { store, db } = await testStore(now);
  const transport = new FakeTransport(server);
  const engine = new SyncEngine({ store, transport, now, timers: clock, random: () => 0.5, ...options });
  return {
    store,
    db,
    transport,
    engine,
    clock,
    /** The live rows, as `table/id → row` (compare with FakeServer.snapshot()). */
    async snapshot(tables: readonly FitnessTable[] = FITNESS_TABLES) {
      const out: Record<string, Record<string, unknown>> = {};
      for (const table of tables) {
        for (const row of await store.rows(table)) out[`${table}/${String(row.id)}`] = row;
      }
      return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
    },
  };
}
export type Device = Awaited<ReturnType<typeof device>>;
