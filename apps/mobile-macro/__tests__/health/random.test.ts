import { rng } from '@macrotracker/mobile-core/test/rng';
import type { SyncRow } from '@macrotracker/shared';
import { deleteEntry, logFoods, restoreEntry, updateEntry } from '../../src/data/actions';
import { pickQuick } from '../../src/data/pick';
import { deleteWeight, logWeight, restoreWeight } from '../../src/data/plan-actions';
import { log_entries, weight_entries } from '../../src/db/schema';
import { keyOf } from '../../src/health/wanted';
import { entryTime } from '../../src/time';
import { failure, phoneHealth } from '../../test/health-device';
import { healthPhone, type HealthPhone, synced } from '../../test/health-sync';
import { sampleRow } from '../../test/rows';

/*
 * Edits, deletes, Undo, Reset, two accounts, a clock that jumps, refusals, and
 * syncs that are killed or edited into at any step. Afterwards Health has each
 * entry of each account once, with its current numbers. Run a failing seed
 * alone to debug it.
 */

const SEEDS = 200;
const ACCOUNTS = ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000b2'] as const;
type Rows = { meals: SyncRow<'log_entries'>[]; weights: SyncRow<'weight_entries'>[] };

const rowsOf = (p: HealthPhone): Rows => ({
  meals: p.db.select().from(log_entries).all(),
  weights: p.db.select().from(weight_entries).all(),
});

/** What Health should have of an account, worked out apart from the app's own code. */
const expected = (account: string, { meals, weights }: Rows) =>
  new Map<string, unknown>([
    ...meals
      .filter((m) => !m.health_uuid)
      .map((m) => {
        const at = new Date(`${m.local_date}T${entryTime(m)}:00`).toISOString();
        return [`meal ${keyOf(account, m.id)}`, [at, m.kcal, m.protein_g]] as const;
      }),
    ...weights.map((w) => [`weight ${keyOf(account, w.id)}`, w.weight_kg] as const),
  ]);
const there = () =>
  new Map<string, unknown>(
    [...phoneHealth.records].map(([k, r]) => [k, r.kind === 'meal' ? [r.at, r.kcal, r.protein_g] : r.kg]),
  );
const sorted = (m: Map<string, unknown>) => [...m].sort(([a], [b]) => a.localeCompare(b));

async function runSeed(seed: number): Promise<void> {
  const r = rng(seed);
  const p = await healthPhone();
  p.on({}, ACCOUNTS[1]);
  let me: string = ACCOUNTS[0];
  /** The server's copy of each account, for when the phone leaves it. */
  const saved = new Map<string, Rows>(ACCOUNTS.map((a) => [a, { meals: [], weights: [] }]));
  const undo: (() => Promise<void>)[] = [];

  const macros = () => ({ kcal: 1 + r.int(900), protein_g: r.int(60), carb_g: r.int(90), fat_g: r.int(40) });
  const time = () => `${String(r.int(24)).padStart(2, '0')}:${String(r.int(60)).padStart(2, '0')}`;
  const date = () => `2026-12-${12 + r.int(8)}`;
  const meal = () => r.pick([...rowsOf(p).meals.filter((m) => !m.health_uuid), undefined]);
  const weight = () => r.pick([...rowsOf(p).weights, undefined]);

  const edits: (() => Promise<unknown>)[] = [
    () => logFoods(p.data, [pickQuick(macros()), pickQuick(macros())], { date: date(), time: time() }),
    () => logWeight(p.data, { kg: 60 + r.int(400) / 10, date: date() }),
    async () => {
      const m = meal();
      if (m) await updateEntry(p.data, m.id, r.next() < 0.5 ? { time: time() } : { macros: macros() });
    },
    async () => {
      const m = meal();
      const row = m && (await deleteEntry(p.data, m.id));
      if (row) undo.push(() => restoreEntry(p.data, row));
    },
    async () => {
      const w = weight();
      const row = w && (await deleteWeight(p.data, w.id));
      if (row) undo.push(() => restoreWeight(p.data, row));
    },
    async () => undo.pop()?.(),
    // From the web, or another phone.
    async () => {
      const w = weight();
      if (w) await p.put('weight_entries', { ...w, weight_kg: 60 + r.int(400) / 10 });
    },
    // The old app is still on somewhere.
    () =>
      p.put(
        'log_entries',
        sampleRow('log_entries', {
          id: r.uuid(),
          food_id: null,
          recipe_id: null,
          health_uuid: 'mt:old',
          created_at: '2026-12-15T08:00:00.000Z',
        }),
      ),
  ];

  /** Leaves the account, or resets it, and has it whole again. */
  const move = async (to: string) => {
    saved.set(me, rowsOf(p));
    undo.length = 0;
    await p.store.replaceAccount({ accountId: to, serverId: 's' });
    expect(await p.sync({ accountId: to })).toBeNull(); // nothing is there yet: nothing may go
    await synced(p.store, to);
    const rows = saved.get(to)!;
    for (const row of rows.meals) await p.put('log_entries', row);
    for (const row of rows.weights) await p.put('weight_entries', row);
    me = to;
  };

  const sync = async () => {
    const stop = r.int(12);
    const how = r.pick(['kill', 'refuse', 'edit', 'leave', 'none'] as const);
    let n = 0;
    let left = false;
    phoneHealth.step = async () => {
      if (n++ !== stop) return;
      if (how === 'kill') throw new Error('killed');
      if (how === 'refuse') throw failure();
      if (how === 'edit') await r.pick(edits)();
      if (how === 'leave') left = true;
    };
    await p.sync({ accountId: me, goOn: () => !left }).catch((e: Error) => {
      if (e.message !== 'killed') throw e;
    });
    phoneHealth.step = null;
  };

  for (let i = 0; i < 30; i++) {
    const x = r.next();
    if (x < 0.6) await r.pick(edits)();
    else if (x < 0.9) await sync();
    else if (x < 0.95) await move(r.pick(ACCOUNTS));
    else p.at.now = new Date(2026, 11, 20 + r.int(3), r.int(24));
  }
  for (const account of ACCOUNTS) {
    await move(account);
    expect(await p.sync({ accountId: account })).toMatchObject({ finished: true });
  }
  saved.set(me, rowsOf(p));
  const all = new Map(ACCOUNTS.flatMap((a) => [...expected(a, saved.get(a)!)]));
  expect(sorted(there())).toEqual(sorted(all));
  phoneHealth.calls = [];
  await p.sync({ accountId: me });
  expect(phoneHealth.calls).toEqual([]);
}

it(`${SEEDS} random histories end with each entry in Health once, as it is now`, async () => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    try {
      await runSeed(seed);
    } catch (e) {
      throw new Error(`seed ${seed}: ${(e as Error).message}`, { cause: e });
    }
  }
}, 120_000);
