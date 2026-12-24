import type * as NativeUi from '@macrotracker/native-ui';
import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { addDays, plan, type SyncTable } from '@macrotracker/shared';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, Alert, type AlertButton } from 'react-native';
import type { MacroData } from '../../src/data/macro-data';
import { planView } from '../../src/data/plan';
import { skipSetup } from '../../src/data/plan-actions';
import type * as Provider from '../../src/data/provider';
import { app_meta, goals, log_entries, programs, targets } from '../../src/db/schema';
import { withSwitchedOff } from '../../src/strategy/partial-days-screen';
import { goalDates } from '../../src/strategy/words';
import { macroDomain } from '../../src/sync/domain';
import { energyIn } from '../../src/ui/energy';
import { ACCOUNT, openDb, startSignedIn } from '../../test/app';
import type { TestDb } from '../../test/db';
import { doubleTap } from '../../test/kit';
import { dataOver, goalRow, markSynced, type PlanSeed, seedPlan, upsertAll } from '../../test/plan-rows';

/*
 * Strategy, Past Goals and Partly Logged Days in the whole app, over a
 * database in memory with no server. It's Tuesday, December 22, 2026.
 */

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

// Every tab is drawn from the start: these would show some of the same rows.
jest.mock('../../src/dashboard/dashboard-screen', () => ({ DashboardScreen: () => null }));
jest.mock('../../src/body/body-screen', () => ({ BodyScreen: () => null }));

/** The app's own data: a change through it reaches the screens, as one from sync does. */
let mockData: MacroData | null;
jest.mock('@macrotracker/native-ui', () => {
  const real = jest.requireActual<{ kit: typeof NativeUi }>('../../test/kit').kit;
  return {
    ...real,
    HeaderActions: function Buttons(p: Parameters<typeof real.HeaderActions>[0]) {
      mockData = jest.requireActual<typeof Provider>('../../src/data/provider').useMacroData();
      return real.HeaderActions(p);
    },
  };
});

const TODAY = '2026-12-22';
let db: TestDb;
let store: SqliteStore<SyncTable>;
let data: MacroData;
let alerts: { title?: string | null; message?: string | null; buttons?: AlertButton[] }[];
/** The button that answers a question; null leaves it open. */
let answer: string | null;

const clock = (day: number, hour = 16) => jest.setSystemTime(new Date(2026, 11, day, hour, 20));
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 16, 20) });
  global.fetch = jest.fn(() => Promise.reject(new TypeError('offline')));
  startSignedIn(true);
  db = await openDb();
  store = new SqliteStore(db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  await store.reset();
  data = dataOver(db as SyncDb, store, { accountId: ACCOUNT });
  alerts = [];
  answer = null;
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
    alerts.push({ title, message, buttons });
    if (answer !== null) buttons?.find((b) => b.text === answer)?.onPress?.();
  });
});
afterEach(() => {
  data.stop();
  jest.restoreAllMocks();
});

const wait = (ms = 100) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async (url = '/strategy', seed: PlanSeed | null = {}) => {
  if (seed) await seedPlan(data, seed);
  await renderRouter('./app', { initialUrl: url });
  await wait();
};
const has = (label: string | RegExp) => expect(screen.getByLabelText(label)).toBeTruthy();
const hasNo = (label: string | RegExp) => expect(screen.queryByLabelText(label)).toBeNull();
const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await wait();
};
const choose = async (name: string, n = 0) => {
  await fireEvent.press(screen.getAllByRole('menuitem', { name })[n]!);
  await wait();
};
/** As an edit from another phone. */
const elsewhere = async (...writes: Parameters<MacroData['write']>[0]) => {
  await act(async () => mockData!.write(writes));
  await wait();
};
const estimate = () => screen.getByTestId('expenditure').props.accessibilityLabel as string;

describe('the check-in', () => {
  it('is a card when it’s due, and one tap or two open one sheet', async () => {
    await open();
    expect(screen.getByText('Your weekly check-in is ready')).toBeTruthy();
    hasNo(/^Next Check-In/);
    hasNo('Check In Early');
    await act(async () => doubleTap(screen.getByRole('button', { name: 'Check In' })));
    await wait();
    expect(screen).toHavePathname('/check-in');
    await act(async () => router.back());
    expect(screen).toHavePathname('/strategy');
  });

  // The day is Thursday (3); the last one was on Thursday, December 17.
  it.each([
    [21, 'Next Check-In: Thursday, in 3 days', false, false],
    [22, 'Next Check-In: Thursday, in 2 days', true, false],
    [23, 'Next Check-In: Thursday, tomorrow', true, false],
    [24, null, false, true],
    [25, null, false, true],
  ])('on December %s', async (day, next, early, due) => {
    clock(day);
    await seedPlan(data, { targets: '2026-12-17' });
    await data.write(upsertAll('app_meta', [{ key: 'targets_update_dow', value: '3' }]));
    await open('/strategy', null);
    if (next) has(next);
    else hasNo(/^Next Check-In/);
    expect(screen.queryByRole('button', { name: 'Check In Early' }) !== null).toBe(early);
    expect(screen.queryByRole('button', { name: 'Check In' }) !== null).toBe(due);
  });

  it('the day picker changes it at once', async () => {
    await open('/strategy', { targets: '2026-12-21' });
    has('Next Check-In: Monday, in 6 days');
    has('Check-In Day: Monday');
    await choose('Friday');
    has('Next Check-In: Friday, in 3 days');
    has('Check-In Day: Friday');
    expect(db.select().from(app_meta).all()).toEqual([{ key: 'targets_update_dow', value: '4' }]);
  });

  it('a day that couldn’t be saved says why, and stays as it was', async () => {
    await open('/strategy', { targets: '2026-12-21' });
    jest.spyOn(mockData!, 'write').mockRejectedValue(new Error('The phone is full.'));
    await choose('Friday');
    expect(alerts).toMatchObject([{ title: 'Couldn’t Change the Day', message: 'The phone is full.' }]);
    has('Check-In Day: Monday');
  });
});

describe('the goal', () => {
  it('shows how far along it is, and its menu opens the flow', async () => {
    await open();
    has('Lose to 74.0 kg');
    has(/^From 84\.0 kg to 74\.0 kg\. \d\.\d kg to go · about \w{3} \d+, 2027$/);
    expect(screen.getByText('Start 84.0 kg')).toBeTruthy();
    expect(screen.getByTestId('progress-fill', { includeHiddenElements: true })).toBeTruthy();
    await choose('Edit Goal');
    expect(screen).toHavePathname('/goal');
    expect(screen).toHaveSearchParams({ mode: 'edit' });
  });

  it('gaining, in pounds', async () => {
    await open('/strategy', {
      profile: { unit_mass: 'lb' },
      goal: { goal_type: 'gain', start_weight_kg: 78, target_weight_kg: 90 },
    });
    has('Gain to 198.4 lb');
    has(/^From 172\.0 lb to 198\.4 lb\. [\d.]+ lb to go/);
  });

  it('reached', async () => {
    await open('/strategy', { goal: { target_weight_kg: 83 } });
    has('From 84.0 kg to 83.0 kg. You’ve reached your target. Set a new goal when you’re ready.');
  });

  it('without a target it says the pace, with no bar', async () => {
    await open('/strategy', { goal: { target_weight_kg: null } });
    has('Lose Weight');
    has('0.5 kg a week');
    expect(screen.queryByTestId('progress-fill', { includeHiddenElements: true })).toBeNull();
  });

  it('maintaining shows the range and which way it’s going', async () => {
    await open('/strategy', { goal: { goal_type: 'maintain', target_weight_kg: 75, rate_value: 0 } });
    has('Maintain at 75.0 kg');
    has('Between 74.3 and 75.7 kg · losing slowly for now');
    expect(screen.queryByTestId('progress-fill', { includeHiddenElements: true })).toBeNull();
  });
});

describe('the week’s targets and the program', () => {
  it('each day has what was in effect then; days before the first say so', async () => {
    await open('/strategy', { targets: TODAY, program: { started_at: `${TODAY}T09:00:00.000Z` } });
    has('Monday, Dec 21: No target');
    has(/^Tuesday, Dec 22, today: [\d,]+ kcal, \d+ grams protein/);
    has(/^Sunday, Dec 27: [\d,]+ kcal/);
    has('Coached · Balanced');
    has('Started: Dec 22, 2026');
    await choose('New Program');
    expect(screen).toHavePathname('/program');
    expect(screen).toHaveSearchParams({ mode: 'new' });
  });

  it('a new program in the middle of the week leaves the days before it', async () => {
    await seedPlan(data, { targets: '2026-12-14' });
    const old = db.select().from(targets).all();
    await data.write(
      upsertAll(
        'targets',
        old.map((t) => ({ ...t, id: `new-${t.weekday}`, effective_date: TODAY, kcal: 1999 })),
      ),
    );
    await open('/strategy', null);
    has(new RegExp(`^Monday, Dec 21: ${energyIn('kcal').format(old[0]!.kcal)} kcal`));
    has(/^Tuesday, Dec 22, today: 1,999 kcal/);
    has(/^Wednesday, Dec 23: 1,999 kcal/);
  });
});

describe('the estimate', () => {
  it('has expenditure, trend weight and what it’s from, in the account’s units', async () => {
    await open('/strategy', { profile: { unit_energy: 'kj', unit_mass: 'lb' } });
    const { estimate: e } = planView(data, TODAY).replay!;
    const energy = energyIn('kj');
    has(
      `Expenditure: ${energy.format(e.expenditureKcal)} ± ${energy.format(e.confidenceBandKcal)} kJ a day, Based on your logging`,
    );
    has(/^Trend Weight: 1\d\d\.\d lb$/);
    has('Last 14 Days: 14 weigh-ins, 13 logged days');
    await press('Partly Logged Days');
    expect(screen).toHavePathname('/partial-days');
  });

  it('says when it’s still partly a formula', async () => {
    await open('/strategy', { days: 1 });
    has(/^Expenditure: .*, Still learning, partly a formula$/);
    has('Last 14 Days: 1 weigh-in, 0 logged days');
  });
});

describe('what’s missing', () => {
  it('a profile', async () => {
    // Or setup would open in front of this.
    await skipSetup(data, ACCOUNT);
    await open('/strategy', { profile: null, targets: null });
    await press('Set Up Your Plan');
    expect(screen).toHavePathname('/setup');
  });

  it.each([
    ['a goal', { goal: null, program: { goal_id: null } }, 'Set a Goal', '/goal'],
    ['a program', { program: null, targets: null }, 'Set a Program', '/program'],
    ['a weigh-in', { weights: null, targets: null }, 'Log Weight', '/log-weight'],
  ] as const)('%s', async (_, seed, row, to) => {
    await open('/strategy', seed);
    const rows = ['Set Up Your Plan', 'Set a Goal', 'Set a Program', 'Log Weight'];
    expect(rows.filter((r) => screen.queryByRole('button', { name: r }))).toEqual([row]);
    has('Partly Logged Days');
    await press(row);
    expect(screen).toHavePathname(to);
  });

  it('no check-in is offered that couldn’t make targets', async () => {
    await open('/strategy');
    expect(screen.getByRole('button', { name: 'Check In' })).toBeTruthy();
    await elsewhere(
      ...db
        .select()
        .from(programs)
        .all()
        .map((p) => ({ table: 'programs', op: 'delete', id: p.id }) as const),
    );
    expect(screen.queryByRole('button', { name: 'Check In' })).toBeNull();
    has('Check-In Day: Monday');
  });
});

describe('before the first full sync', () => {
  it.each(['/strategy', '/past-goals', '/partial-days'])('%s says so, and why it stopped', async (url) => {
    await open(url, { synced: false });
    const says = () => screen.getAllByText('Your plan appears once your whole account is on this phone.');
    expect(says().length).toBeGreaterThan(0);
    expect(screen.getAllByText('Your server can’t be reached.').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('expenditure')).toBeNull();
    // Trying again: a spinner while the server takes its time.
    const asked = jest.mocked(global.fetch).mockImplementation(() => new Promise(() => undefined));
    asked.mockClear();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Try Again' }).at(-1)!);
    await wait();
    expect(asked).toHaveBeenCalled();
    expect(screen.getAllByLabelText('Syncing').length).toBeGreaterThan(0);
    await act(async () => markSynced(mockData!));
    await wait();
    expect(screen.queryByText('Your plan appears once your whole account is on this phone.')).toBeNull();
  });
});

describe('Past Goals', () => {
  const OLD = goalRow({
    id: 'goal-0',
    goal_type: 'gain',
    start_date: '2025-02-01',
    target_weight_kg: 88,
    status: 'archived',
    created_at: '2025-02-01T08:00:00.000Z',
    ended_at: '2025-06-01T12:00:00.000Z',
  });
  const DONE = goalRow({
    id: 'goal-00',
    goal_type: 'maintain',
    start_date: '2024-02-01',
    target_weight_kg: null,
    status: 'completed',
    created_at: '2024-02-01T08:00:00.000Z',
  });
  const show = async () => {
    await seedPlan(data);
    await data.write(upsertAll('goals', [OLD, DONE]));
    await open('/past-goals', null);
  };
  const stored = () =>
    new Map(
      db
        .select()
        .from(goals)
        .all()
        .map((g) => [g.id, g]),
    );

  it('lists the current one, then the earlier ones with their dates', async () => {
    await show();
    has('Lose to 74.0 kg, Started Jan 1, 2026');
    has('More for Gain to 88.0 kg, Feb 1, 2025 – Jun 1, 2025');
    // Completed by the other app, with no end.
    has('More for Maintain Weight, Started Feb 1, 2024');
    expect(screen.getAllByRole('menuitem', { name: 'Delete Goal' })).toHaveLength(2);
  });

  it('reopening asks, then leaves one active goal and new targets', async () => {
    await show();
    await choose('Reopen Goal');
    expect(alerts[0]!.message).toContain('changes your targets, starting today');
    expect(stored().get('goal-0')!.status).toBe('archived');
    await act(async () => alerts[0]!.buttons!.find((b) => b.text === 'Reopen Goal')!.onPress!());
    await wait();
    expect([...stored().values()].filter((g) => g.status === 'active').map((g) => g.id)).toEqual(['goal-0']);
    const now = db
      .select()
      .from(targets)
      .all()
      .filter((t) => t.effective_date === TODAY);
    expect(now.map((t) => t.reason)).toEqual(Array(7).fill('goal_change'));
    expect(plan.activeProgram(db.select().from(programs).all())!.goal_id).toBe('goal-0');
    has(/^Gain to 88\.0 kg, Started Feb 1, 2025$/);
  });
  it('Cancel changes nothing; Delete removes only that goal', async () => {
    await show();
    const before = db.select().from(targets).all();
    answer = 'Cancel';
    await choose('Delete Goal');
    expect(stored().size).toBe(3);
    answer = 'Delete Goal';
    await choose('Delete Goal');
    expect([...stored().keys()].sort()).toEqual(['goal-00', 'goal-1']);
    expect(db.select().from(targets).all()).toEqual(before);
    hasNo(/^More for Gain/);
  });

  it.each([
    ['Reopen Goal', 'Couldn’t Reopen'],
    ['Delete Goal', 'Couldn’t Delete'],
  ])('%s says when the goal was deleted on another phone meanwhile', async (item, title) => {
    await show();
    await choose(item);
    const question = alerts.pop()!;
    await elsewhere({ table: 'goals', op: 'delete', id: 'goal-0' });
    await act(async () => question.buttons!.find((b) => b.text === item)!.onPress!());
    await wait();
    expect(alerts).toMatchObject([{ title, message: 'This goal was deleted.' }]);
    expect(stored().get('goal-1')!.status).toBe('active');
  });

  it('a second active goal, from a phone that was offline, is an earlier one', async () => {
    await seedPlan(data);
    await data.write(upsertAll('goals', [{ ...OLD, status: 'active', ended_at: null }]));
    await open('/past-goals', null);
    has('Lose to 74.0 kg, Started Jan 1, 2026');
    has('More for Gain to 88.0 kg, Started Feb 1, 2025');
  });

  it('says when there are none', async () => {
    await open('/past-goals');
    has('No earlier goals yet.');
  });

  it('goalDates', () => {
    expect(goalDates({ ...OLD, ended_at: 'soon' })).toBe('Started Feb 1, 2025');
    expect(goalDates({ ...OLD, ended_at: '2025-02-01T12:00:00.000Z' })).toBe('Feb 1, 2025');
  });
});

describe('Partly Logged Days', () => {
  const intakes = (low: Record<string, number>) => ({
    ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [addDays(TODAY, i - 59), 2400])),
    ...low,
  });
  const LOW = { '2026-12-10': 640, '2026-12-16': 500 };
  const seed = { days: 60, intakes: intakes(LOW) };
  const box = (name: string) => screen.getByRole('switch', { name });
  const flip = async (name: string, on: boolean) => {
    await fireEvent(box(name), 'valueChange', on);
    await wait();
  };
  const marked = () =>
    plan.parsePartialDays(
      db
        .select()
        .from(app_meta)
        .all()
        .find((m) => m.key === 'partial_days')?.value,
    );

  it('newest first, and the estimate follows each switch', async () => {
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await open('/partial-days', seed);
    expect(screen.getAllByRole('switch').map((s) => s.props.accessibilityLabel as string)).toEqual([
      'Leave out Wed, Dec 16',
      'Leave out Thu, Dec 10',
    ]);
    expect(screen.getByText('640 kcal logged')).toBeTruthy();
    const all = estimate();
    await flip('Leave out Thu, Dec 10', true);
    const without = estimate();
    expect(without).not.toBe(all);
    expect(box('Leave out Thu, Dec 10').props.value).toBe(true);
    expect(said).toHaveBeenLastCalledWith(without.replace(/, Based.*|, Still.*/, ''));
    await flip('Leave out Wed, Dec 16', true);
    expect([...marked()]).toEqual(['2026-12-10', '2026-12-16']);
    await flip('Leave out Wed, Dec 16', false);
    expect(estimate()).toBe(without);
    await flip('Leave out Thu, Dec 10', false);
    expect(estimate()).toBe(all);
    // The food itself is still in the Diary.
    expect(db.select().from(log_entries).all()).toHaveLength(60);
  });

  it('a marked day that looks whole can be switched off and on again', async () => {
    await seedPlan(data, seed);
    await data.write(upsertAll('app_meta', [{ key: 'partial_days', value: '["2026-12-01"]' }]));
    await open('/partial-days', null);
    expect(box('Leave out Tue, Dec 1').props.value).toBe(true);
    await flip('Leave out Tue, Dec 1', false);
    expect(marked().size).toBe(0);
    expect(box('Leave out Tue, Dec 1').props.value).toBe(false);
    await flip('Leave out Tue, Dec 1', true);
    expect([...marked()]).toEqual(['2026-12-01']);
  });

  it('settings that can’t be read count as none, and only a switch writes them', async () => {
    await seedPlan(data, seed);
    await data.write(upsertAll('app_meta', [{ key: 'partial_days', value: '{oops' }]));
    await open('/partial-days', null);
    expect(screen.getAllByRole('switch').map((s) => s.props.value as boolean)).toEqual([false, false]);
    expect(db.select().from(app_meta).all()).toEqual([{ key: 'partial_days', value: '{oops' }]);
    await flip('Leave out Wed, Dec 16', true);
    expect([...marked()]).toEqual(['2026-12-16']);
  });

  it('a switch that couldn’t be saved says why and goes back', async () => {
    await open('/strategy', seed);
    await press('Partly Logged Days');
    jest.spyOn(mockData!, 'write').mockRejectedValue(new Error('The phone is full.'));
    await flip('Leave out Wed, Dec 16', true);
    expect(alerts).toMatchObject([{ title: 'Couldn’t Change This Day', message: 'The phone is full.' }]);
    expect(box('Leave out Wed, Dec 16').props.value).toBe(false);
  });

  it('says when no day does, and when there’s no estimate', async () => {
    await open('/partial-days', { weights: null, targets: null });
    expect(screen.getByText('No days look partly logged.')).toBeTruthy();
    has('No estimate yet, It starts with your first weigh-in');
  });

  it('withSwitchedOff puts each back in its place, once', () => {
    const day = (date: string, marked = false) => ({ date, kcal: 1, marked });
    const days = [day('2026-12-16', true), day('2026-12-01')];
    expect(withSwitchedOff(days, [day('2026-12-16')])).toBe(days);
    expect(withSwitchedOff(days, [day('2026-12-10')]).map((d) => d.date)).toEqual([
      '2026-12-16',
      '2026-12-10',
      '2026-12-01',
    ]);
  });
});
