import { act, render, screen, waitFor } from '@testing-library/react-native';
import { type LocalWrite, SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { addDays, plan, type SyncTable } from '@macrotracker/shared';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import {
  useCheckInPreview,
  useCurrentWeek,
  useGoals,
  useLikelyPartialDays,
  usePlan,
  useProgramDraft,
  useSetupNeeded,
  useWeights,
} from '../../src/data/plan-hooks';
import { type Actions, MacroDataProvider, useActions, useDataState } from '../../src/data/provider';
import { targets } from '../../src/db/schema';
import { SessionProvider } from '../../src/session';
import { macroDomain } from '../../src/sync/domain';
import { SyncProvider, useSyncStatus } from '../../src/sync/provider';
import { localDate } from '../../src/time';
import { ACCOUNT, openDb } from '../../test/app';
import type { TestDb } from '../../test/db';
import { startNetwork } from '../../test/network';
import {
  dataOver,
  type PlanSeed,
  planSeed,
  seedPlan,
  upsertAll,
  weightRow,
  intakeRow,
} from '../../test/plan-rows';

/* The hooks, the actions and PlanKeeper inside the app's own providers, with a server that answers. */

jest.mock(
  'expo-secure-store',
  () => jest.requireActual<{ secureStore: object }>('../../test/app').secureStore,
);
jest.mock('../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<{ openDb: () => unknown }>('../../test/app').openDb(),
}));
jest.mock('../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<{ bundledFoods: object }>('../../test/app').bundledFoods,
}));

const App = ({ children }: { children: ReactNode }) => (
  <SessionProvider>
    <SyncProvider>
      <MacroDataProvider>{children}</MacroDataProvider>
    </SyncProvider>
  </SessionProvider>
);

const today = () => localDate(new Date());
/** A last check-in after which one is due on any weekday: a week and the two days it may be early. */
const due = () => addDays(today(), -9);
let actions: Actions;
let sync: ReturnType<typeof useSyncStatus>;
let view: ReturnType<typeof usePlan>;
let draws = 0;
function Probe() {
  draws++;
  actions = useActions();
  sync = useSyncStatus();
  view = usePlan();
  const preview = useCheckInPreview();
  const lines: Record<string, unknown> = {
    state: useDataState(),
    synced: view?.synced,
    replay: view?.replay?.days.length,
    due: view?.checkIn?.isDue,
    goals: useGoals()?.length,
    preview: preview && preview.week.length,
    week: useCurrentWeek()?.filter(Boolean).length,
    partial: useLikelyPartialDays(21)
      ?.map((d) => `${d.date} ${d.marked}`)
      .join(),
    // Made anew at each draw, as a screen may.
    draft: useProgramDraft({ ...plan.choicesOf(null) })?.length,
    weights: useWeights()?.length,
    setup: useSetupNeeded(),
  };
  return (
    <>
      {Object.entries(lines).map(([k, v]) => (
        <Text key={k} testID={k}>
          {String(v)}
        </Text>
      ))}
    </>
  );
}
const shows = (lines: Record<string, unknown>) =>
  waitFor(() => {
    for (const [k, v] of Object.entries(lines)) expect([k, text(k)]).toEqual([k, String(v)]);
  });
const text = (id: string) => screen.getByTestId(id).props.children as string;

let net: Awaited<ReturnType<typeof startNetwork>>;
let db: TestDb;
beforeEach(async () => {
  net = await startNetwork();
  db = await openDb();
  db.run('delete from prefs');
  draws = 0;
});

const store = () =>
  new SqliteStore<SyncTable>(db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
/** On this phone before the app opens. */
const seedHere = (seed: PlanSeed) => seedPlan(dataOver(db as SyncDb, store(), { accountId: ACCOUNT }), seed);
/** In the account, from another phone. */
function seedServer(seed: PlanSeed): void {
  const s = planSeed(today(), seed);
  otherPhone([
    ...upsertAll('user_profile', s.profile ? [s.profile] : []),
    ...upsertAll('goals', s.goals),
    ...upsertAll('programs', s.programs),
    ...upsertAll('targets', s.targets),
    ...upsertAll(
      'weight_entries',
      Object.entries(s.weights).map(([d, kg]) => weightRow(d, kg)),
    ),
  ]);
}
/** Edits pushed from another phone, in the 500s a push may hold. */
function otherPhone(rows: LocalWrite<SyncTable>[]): void {
  const now = new Date().toISOString();
  const changes = rows.map((w) => {
    if (w.op !== 'upsert') throw new Error('only rows');
    const { table, row } = w;
    const id = String((row as { id: string }).id);
    return { change_id: crypto.randomUUID(), table, id, op: 'insert' as const, changed_at: now, row };
  });
  for (let i = 0; i < changes.length; i += 500)
    net.mine.push({ schema_version: 11, client_now: now, changes: changes.slice(i, i + 500) });
}
const offline = () => net.net.at.clear();

it('works nothing out until the whole account is here, and again after Reset', async () => {
  offline();
  await seedHere({ synced: false, targets: due() });
  await render(<Probe />, { wrapper: App });
  const before = {
    synced: false,
    replay: undefined,
    due: undefined,
    preview: undefined,
    draft: undefined,
    partial: '',
  };
  await shows({ state: 'ready', ...before, goals: 1, week: 7, weights: 30, setup: false });
  await expect(actions.startGoal({ type: 'lose', targetKg: 70, rateKg: 0.5 })).rejects.toThrow(
    'still syncing',
  );

  net.net.at.set('http://100.64.0.7:8080', net.home);
  await act(async () => sync.syncNow());
  await shows({ synced: true, replay: 30, due: true, preview: 7, draft: 7 });

  offline();
  await act(async () => sync.resetLocal());
  await shows({ ...before, goals: 0, week: 0, weights: 0, setup: false });
});

it('every read follows a change of the plan', async () => {
  offline();
  await seedHere({ targets: due() });
  await render(<Probe />, { wrapper: App });
  await shows({ synced: true, due: true, setup: false });
  const day = addDays(today(), -2);
  await act(async () => {
    await actions.startGoal({ type: 'gain', targetKg: 90, rateKg: 0.2 });
    await actions.setPartialDay(day, true);
    await actions.logWeight({ kg: 81 });
  });
  await shows({ goals: 2, due: false, partial: `${day} true`, weights: 31 });
  expect(view!.goal!.goal_type).toBe('gain');
  // Nothing goes round and round: the choices are a new object at each draw.
  const settled = draws;
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(draws).toBe(settled);
});

describe('setup', () => {
  it('is offered once the account turns out to have no profile, until it’s skipped', async () => {
    await render(<Probe />, { wrapper: App });
    await shows({ synced: true, setup: true });
    await act(async () => actions.skipSetup('someone else'));
    await shows({ setup: true });
    await act(async () => actions.skipSetup(ACCOUNT));
    await shows({ setup: false });
  });

  it('isn’t offered while the account hasn’t arrived, nor when it has a profile', async () => {
    seedServer({});
    offline();
    await render(<Probe />, { wrapper: App });
    await shows({ state: 'ready', synced: false, setup: false });
    net.net.at.set('http://100.64.0.7:8080', net.home);
    const seen: string[] = [];
    const watch = setInterval(() => seen.push(text('setup')), 1);
    await act(async () => sync.syncNow());
    await shows({ synced: true, goals: 1, setup: false });
    clearInterval(watch);
    expect(seen).not.toContain('true');
  });
});

describe('the first targets', () => {
  const stored = () => db.select().from(targets).all();

  it('are issued by the app itself once, when all it takes for them is there', async () => {
    await seedHere({ targets: null, weights: null });
    await render(<Probe />, { wrapper: App });
    await shows({ synced: true, week: 0 });
    expect(stored()).toEqual([]);
    await act(async () => void (await actions.logWeight({ kg: 80 })));
    await shows({ week: 7, due: false });
    expect(stored().map((t) => t.reason)).toEqual(Array(7).fill('initial'));
    const [first] = stored();
    await act(async () => void (await actions.logWeight({ kg: 81 })));
    expect(stored()[0]).toEqual(first);
    expect(stored()).toHaveLength(7);
  });

  it('aren’t in the place of ones still arriving, nor of old ones', async () => {
    seedServer({ targets: addDays(today(), -20) });
    await render(<Probe />, { wrapper: App });
    await shows({ synced: true, due: true, week: 7 });
    expect(stored().map((t) => t.reason)).toEqual(Array(7).fill('check_in'));
    expect(await store().pendingCount()).toBe(0);
  });

  it('aren’t issued between the pages of a sync', async () => {
    // Synced before, when the account was empty.
    await seedHere({ profile: null, goal: null, program: null, weights: null, intakes: null, targets: null });
    const weights = Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [addDays(today(), -i), 80]));
    seedServer({ weights, targets: null });
    otherPhone(upsertAll('targets', planSeed(today(), { targets: addDays(today(), -3) }).targets));
    await render(<Probe />, { wrapper: App });
    await shows({ weights: 1200, week: 7 });
    expect(stored().map((t) => t.reason)).toEqual(Array(7).fill('check_in'));
    expect(await store().pendingCount()).toBe(0);
  });

  it('aren’t issued on half of what arrived, when a sync stops between its pages', async () => {
    // Synced before, when the account was empty.
    await seedHere({ profile: null, goal: null, program: null, weights: null, intakes: null, targets: null });
    const old = addDays(today(), -700);
    const eaten = Array.from({ length: 496 }, (_, i) => intakeRow(addDays(old, i), 2000));
    const s = planSeed(today(), { targets: addDays(today(), -3) });
    otherPhone(upsertAll('log_entries', eaten));
    otherPhone([
      ...upsertAll('user_profile', [s.profile!]),
      ...upsertAll('goals', s.goals),
      ...upsertAll('programs', s.programs),
      ...upsertAll('weight_entries', [weightRow(old, 110)]),
    ]);
    otherPhone(upsertAll('targets', s.targets));
    const real = global.fetch;
    let pulls = 0;
    let drop = true;
    global.fetch = ((input: string | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.url;
      if (drop && url.includes('since=') && ++pulls > 1)
        return Promise.reject(new TypeError('Network request failed'));
      return real(input, init);
    }) as typeof fetch;
    await render(<Probe />, { wrapper: App });
    await shows({ weights: 1 });
    await act(async () => new Promise((r) => setTimeout(r, 300)));
    expect(pulls).toBeGreaterThan(1);
    expect(stored()).toEqual([]);
    drop = false;
    await act(async () => sync.syncNow());
    await shows({ week: 7 });
    expect(stored().map((t) => t.reason)).toEqual(Array(7).fill('check_in'));
    global.fetch = real;
  });

  it('aren’t issued before the first full sync', async () => {
    offline();
    await seedHere({ targets: null, synced: false });
    await render(<Probe />, { wrapper: App });
    await shows({ state: 'ready', synced: false, weights: 30 });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(stored()).toEqual([]);
  });
});
