import { type LocalWrite, SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { addDays, engine, plan, type SyncTable } from '@macrotracker/shared';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, Dimensions } from 'react-native';
import { currentWeek, planRows } from '../../src/data/plan';
import { app_meta, targets } from '../../src/db/schema';
import { macroDomain } from '../../src/sync/domain';
import { energyIn } from '../../src/ui/energy';
import { weightIn } from '../../src/ui/weight';
import { ACCOUNT, startSignedIn } from '../../test/app';
import { doubleTap, sheetCount } from '../../test/kit';
import { startNetwork } from '../../test/network';
import { dataOver, type PlanSeed, seedPlan, weightRow } from '../../test/plan-rows';

/*
 * The check-in in the whole app, over a database in memory and a server that
 * answers. It's Thursday, December 24, 2026, 4:20 PM where the phone is; the
 * targets are from the Thursday before.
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
jest.mock('@macrotracker/native-ui', () => jest.requireActual<{ kit: object }>('../../test/kit').kit);

const TODAY = '2026-12-24';
/** 2,100 kcal a day, but 700 on Tuesday. */
const intakes = (over: Record<string, number> = { '2026-12-22': 700 }) => ({
  ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [addDays(TODAY, i - 29), 2100])),
  ...over,
});

let n: Awaited<ReturnType<typeof startNetwork>>;
let store: SqliteStore<SyncTable>;
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 24, 16, 20) });
  n = await startNetwork();
  store = new SqliteStore(n.db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
});
afterEach(() => jest.restoreAllMocks());

/** What's on the phone now, as the data layer reads it. */
const data = () => dataOver(n.db as SyncDb, store, { accountId: ACCOUNT });
const seed = (s: PlanSeed = {}) => seedPlan(data(), s);
const preview = () => plan.checkInPreview(planRows(data()), TODAY)!;
/** Changes the current targets, as a check-in with other numbers would have made them. */
const retarget = (change: Partial<plan.TargetRow>) =>
  store.write(
    storedTargets().map((t) => ({
      table: 'targets',
      op: 'upsert',
      row: { ...(t as plan.TargetRow), ...change },
    })),
    { accountId: ACCOUNT },
  );
const weekNow = () => currentWeek(data(), TODAY).map((t) => t!.kcal);
const storedTargets = () => n.db.select().from(targets).all();
const issued = (date = TODAY) => storedTargets().filter((t) => t.effective_date === date);
const partialDays = () =>
  n.db
    .select()
    .from(app_meta)
    .all()
    .find((m) => m.key === 'partial_days')?.value;
/** Pushed from another phone. */
function otherPhone(rows: LocalWrite<SyncTable>[]): void {
  const now = new Date().toISOString();
  n.mine.push({
    schema_version: 11,
    client_now: now,
    changes: rows.map((w) => {
      if (w.op !== 'upsert') throw new Error('only rows');
      const { table, row } = w;
      const id = String((row as { id: string }).id);
      return { change_id: crypto.randomUUID(), table, id, op: 'insert' as const, changed_at: now, row };
    }),
  });
}

const wait = (ms = 100) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async (url = '/check-in') => {
  await renderRouter('./app', { initialUrl: url });
  await wait();
};
const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await wait();
};
/** The one thing on the screen whose label starts like this. */
const label = (start: string) =>
  screen.getByLabelText(new RegExp(`^${start}: `)).props.accessibilityLabel as string;
/** A day's row of old and new numbers, under the chart that has the day too. */
const change = (day: string) =>
  screen.getAllByLabelText(new RegExp(`^${day}: `)).at(-1)!.props.accessibilityLabel as string;
const leaveOut = (day: string) => screen.getByLabelText(`Leave Out ${day}`);
const flip = async (day: string, on: boolean) => {
  await fireEvent(leaveOut(day), 'valueChange', on);
  await wait();
};

describe('Last 7 Days', () => {
  it('has what the check-in is based on', async () => {
    await seed({
      intakes: { ...intakes({}), '2026-12-18': 2450 },
      weights: Object.fromEntries(
        Array.from({ length: 30 }, (_, i) => [addDays(TODAY, i - 29), 82 - i * 0.1] as const).filter(
          ([d]) => d !== '2026-12-20',
        ),
      ),
    });
    const { expenditureKcal } = preview();
    await retarget({ expenditure_estimate: expenditureKcal - 40 });
    await open();
    const p = preview();
    const kg = weightIn('kg');
    expect(p.trendChangeKg).toBeLessThan(-0.1);
    expect(label('Average Eaten')).toBe('Average Eaten: 2,150 kcal, 7 of 7 days logged');
    expect(label('Weight Trend')).toBe(
      `Weight Trend: ${kg.format(p.trendKg)}, −${kg.format(-p.trendChangeKg!)} over 7 days · 6 weigh-ins`,
    );
    expect(label('Expenditure')).toBe(
      `Expenditure: ${energyIn('kcal').format(expenditureKcal)} kcal, Up 40 kcal since your last check-in`,
    );
  });

  it.each([
    [40, 'Down 40 kcal since your last check-in'],
    [9, 'About the same as at your last check-in'],
    [-9, 'About the same as at your last check-in'],
    [-10, 'Up 10 kcal since your last check-in'],
  ])('expenditure that was %d kcal higher: %s', async (more, words) => {
    await seed();
    const { expenditureKcal } = preview();
    await retarget({ expenditure_estimate: expenditureKcal + more });
    await open();
    expect(label('Expenditure')).toContain(`, ${words}`);
  });

  it('with no food and one weigh-in in the week says so', async () => {
    await seed({ intakes: { '2026-12-10': 2000 }, weights: { '2026-12-10': 80, '2026-12-22': 80.5 } });
    await open();
    expect(label('Average Eaten')).toBe('Average Eaten: Nothing logged');
    expect(label('Weight Trend')).toMatch(/ · 1 weigh-in$/);
  });

  it('is in lb and kJ for an account that uses them, and so are the new targets', async () => {
    await seed({ intakes: intakes({}), profile: { unit_mass: 'lb', unit_energy: 'kj' } });
    await open();
    expect(label('Average Eaten')).toBe('Average Eaten: 8,786 kJ, 7 of 7 days logged');
    expect(label('Weight Trend')).toMatch(/^Weight Trend: 17\d\.\d lb, −\d\.\d lb over 7 days/);
    expect(label('Expenditure')).toMatch(/ kJ/);
    expect(label('Expenditure')).not.toMatch(/kcal/);
    const [after] = preview().week;
    expect(change('Monday')).toContain(`${energyIn('kj').format(after!.kcal)} kJ`);
  });
});

describe('New Targets', () => {
  it('has each day’s old and new numbers, in words for screen readers', async () => {
    await seed({ intakes: intakes() });
    await retarget({ kcal: 2300, protein_g: 100 });
    await open();
    const e = energyIn('kcal');
    const [monday] = preview().week;
    expect(
      screen.getByLabelText(new RegExp(`^Monday: 2,300 to ${e.format(monday!.kcal)} kcal, `)),
    ).toBeTruthy();
    expect(screen.getAllByText(`2,300 → ${e.format(monday!.kcal)} kcal`)).toHaveLength(7);
    expect(
      screen.getByLabelText(new RegExp(`^Monday: .* protein 100 to ${e.format(monday!.proteinG)} grams`)),
    ).toBeTruthy();
    // The new week itself.
    expect(
      screen.getByLabelText(new RegExp(`^Thursday, today: ${e.format(preview().week[3]!.kcal)} kcal, `)),
    ).toBeTruthy();
    expect(screen.queryByText('Your targets stay the same')).toBeNull();
  });

  it('says when nothing changes', async () => {
    await seed({ targets: TODAY });
    await open();
    expect(screen.getByText('Your targets stay the same')).toBeTruthy();
    expect(screen.queryByText(/→/)).toBeNull();
  });

  it('works before there were any targets', async () => {
    await seed({ targets: null });
    // PlanKeeper issues the first ones by itself; not when it can't write.
    jest.spyOn(SqliteStore.prototype, 'write').mockRejectedValue(new Error('Full.'));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await open();
    expect(change('Monday')).toBe(
      `Monday: ${energyIn('kcal').format(preview().week[0]!.kcal)} kcal, no target before`,
    );
    expect(label('Expenditure')).not.toMatch(/last check-in/);
  });

  it('says that a manual program’s numbers don’t change', async () => {
    const days = Array.from({ length: 7 }, () => ({
      calorieShare: 1,
      carbShare: 0.5,
      fixed: { kcal: 2000, proteinG: 150, carbG: 200, fatG: 67, effectiveDate: null },
    }));
    await seed({
      program: { program_style: 'manual', day_plan: engine.encodeDayPlans(days) },
    });
    await open();
    expect(screen.getByText('Your targets stay the same')).toBeTruthy();
    expect(screen.getByText(/^You entered this program’s numbers yourself/)).toBeTruthy();
  });

  it('a coached program doesn’t say that', async () => {
    await seed();
    await open();
    expect(screen.getByText('New Targets')).toBeTruthy();
    expect(screen.queryByText(/^You entered this program’s numbers yourself/)).toBeNull();
  });
});

describe('Partly Logged Days', () => {
  it('leaving one out changes the new targets at once, and Not Now keeps the day out and the targets', async () => {
    await seed({ intakes: intakes() });
    await open('/');
    await press(/^Weekly Check-In/);
    const old = weekNow();
    const before = label('Expenditure');
    expect(leaveOut('Tue, Dec 22').props.value).toBe(false);
    expect(screen.getByText('700 kcal logged')).toBeTruthy();
    const monday = change('Monday');

    await flip('Tue, Dec 22', true);
    expect(screen).toHavePathname('/check-in');
    expect(leaveOut('Tue, Dec 22').props.value).toBe(true);
    expect(label('Expenditure')).not.toBe(before);
    expect(change('Monday')).not.toBe(monday);
    expect(change('Monday')).toContain(` ${energyIn('kcal').format(preview().week[0]!.kcal)} kcal`);

    await press('Not Now');
    expect(screen).toHavePathname('/');
    expect(partialDays()).toBe('["2026-12-22"]');
    expect(issued()).toEqual([]);
    expect(weekNow()).toEqual(old);
    expect(screen.getByText('Weekly Check-In')).toBeTruthy();
  });

  it('a day counted again stays there, to leave out after all', async () => {
    await seed({ intakes: intakes({}) });
    // It doesn't look partly logged: someone marked it.
    await store.write(
      [{ table: 'app_meta', op: 'upsert', row: { key: 'partial_days', value: '["2026-12-20"]' } }],
      { accountId: ACCOUNT },
    );
    await open();
    await flip('Sun, Dec 20', false);
    expect(partialDays()).toBe('[]');
    expect(leaveOut('Sun, Dec 20').props.value).toBe(false);
    await flip('Sun, Dec 20', true);
    expect(partialDays()).toBe('["2026-12-20"]');
  });

  it('isn’t there without any', async () => {
    await seed({ intakes: intakes({}) });
    await open();
    expect(screen.getByText('Last 7 Days')).toBeTruthy();
    expect(screen.queryByText('Partly Logged Days')).toBeNull();
  });

  it('says why a day couldn’t be left out', async () => {
    await seed({ intakes: intakes() });
    await open();
    jest.spyOn(SqliteStore.prototype, 'write').mockRejectedValueOnce(new Error('The phone is full.'));
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await flip('Tue, Dec 22', true);
    expect(said).toHaveBeenLastCalledWith('The phone is full.');
    expect(screen.getByText('The phone is full.')).toBeTruthy();
    expect(leaveOut('Tue, Dec 22').props.value).toBe(false);
    await flip('Tue, Dec 22', true);
    // What it changes is elsewhere on the screen.
    const spoken = said.mock.lastCall![0];
    expect(spoken).toMatch(/^Expenditure: [\d,]+ kcal$/);
    expect(label('Expenditure').startsWith(spoken)).toBe(true);
    expect(screen.queryByText('The phone is full.')).toBeNull();
    expect(leaveOut('Tue, Dec 22').props.value).toBe(true);
  });
});

describe('Accept', () => {
  it('writes the week, closes, and the Dashboard’s row goes', async () => {
    await seed();
    await open('/');
    await press(/^Weekly Check-In/);
    expect(sheetCount()).toBe(2);
    const week = preview().week.map((t) => t.kcal);
    await press('Accept');
    expect(screen).toHavePathname('/');
    expect(sheetCount()).toBe(1);
    expect(screen.queryByText('Weekly Check-In')).toBeNull();
    const rows = issued().sort((a, b) => a.weekday! - b.weekday!);
    expect(rows.map((t) => [t.weekday, t.reason, t.kcal])).toEqual(
      week.map((kcal, i) => [i + 1, 'check_in', kcal]),
    );
  });

  it('two taps write once and close one screen', async () => {
    await seed();
    await open('/');
    await press(/^Weekly Check-In/);
    const write = jest.spyOn(SqliteStore.prototype, 'write');
    await act(async () => doubleTap(screen.getByRole('button', { name: 'Accept' })));
    await wait();
    expect(write).toHaveBeenCalledTimes(1);
    expect(sheetCount()).toBe(1);
  });

  it('is for the day of the tap', async () => {
    jest.setSystemTime(new Date(2026, 11, 24, 23, 59, 30));
    startSignedIn(true); // the session of 4:20 PM has run out
    await seed();
    await open();
    // Midnight passes, and nothing has drawn since.
    jest.setSystemTime(new Date(2026, 11, 25, 0, 0, 1));
    await press('Accept');
    expect(issued(TODAY)).toEqual([]);
    expect(issued('2026-12-25')).toHaveLength(7);
  });

  it('a failed write stays open, says why, and can be tried again', async () => {
    await seed();
    await open();
    jest.spyOn(SqliteStore.prototype, 'write').mockRejectedValueOnce(new Error('The phone is full.'));
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await press('Accept');
    expect(said).toHaveBeenLastCalledWith('The phone is full.');
    expect(screen).toHavePathname('/check-in');
    expect(screen.getByText('The phone is full.')).toBeTruthy();
    expect(issued()).toEqual([]);
    await press('Accept');
    expect(screen).toHavePathname('/');
    expect(issued()).toHaveLength(7);
  });
});

describe('sync', () => {
  it('opening it starts one, and the figures follow what arrives', async () => {
    await seed({ weights: { '2026-12-01': 82, '2026-12-22': 81 } });
    await open('/');
    await wait(5000);
    otherPhone([
      {
        table: 'weight_entries',
        op: 'upsert',
        row: { ...weightRow('2026-12-23', 80), id: crypto.randomUUID() },
      },
    ]);
    await wait(5000);
    expect(preview().weighIns).toBe(1); // nothing asked for it yet
    await press(/^Weekly Check-In/);
    await wait(1000);
    expect(label('Weight Trend')).toMatch(/ · 2 weigh-ins$/);
  });

  it('accepted on another phone while it’s open: the old numbers follow', async () => {
    await seed({ intakes: intakes() });
    await open();
    await wait(5000);
    expect(screen.queryByText('Your targets stay the same')).toBeNull();
    const at = { today: TODAY, now: new Date().toISOString() };
    otherPhone(
      plan
        .issueTargets(planRows(data()), at, 'check_in')
        .map((row) => ({ table: 'targets', op: 'upsert', row })),
    );
    // Anything that syncs, such as an edit here.
    await flip('Tue, Dec 22', true);
    await flip('Tue, Dec 22', false);
    await wait(10_000);
    expect(screen.getByText('Your targets stay the same')).toBeTruthy();
  });

  it('before the first full sync says it’s still coming, or why it isn’t', async () => {
    n.net.at.clear();
    await seed({ synced: false });
    await open();
    expect(screen.getByText('Your plan appears once your whole account is on this phone.')).toBeTruthy();
    expect(screen.getByText('Your server can’t be reached.')).toBeTruthy();
    expect(screen.queryByText('Accept')).toBeNull();
    await press('Close');
    expect(screen).toHavePathname('/');
  });
});

describe('with nothing to go on', () => {
  it.each<[string, PlanSeed, string, string, string]>([
    ['profile', { profile: null, targets: null }, 'Set up your plan first.', 'Set Up Your Plan', '/setup'],
    ['weigh-in', { weights: null, targets: null }, 'Log your weight first.', 'Log Weight', '/log-weight'],
    ['goal', { goal: null, program: null, targets: null }, 'Set a goal first.', 'New Goal', '/goal'],
    ['program', { program: null, targets: null }, 'Set a program first.', 'New Program', '/program'],
  ])('without a %s says so and opens what adds it', async (_, s, words, row, path) => {
    await seed(s);
    await open();
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByText('Accept')).toBeNull();
    await press(row);
    expect(screen).toHavePathname(path);
  });
});

it('at large text the buttons and the days’ numbers go under each other', async () => {
  const window = Dimensions.get('window');
  jest.spyOn(Dimensions, 'get').mockReturnValue({ ...window, fontScale: 2 });
  await seed();
  await open();
  expect(screen.getByTestId('change-1')).toHaveStyle({ flexDirection: 'column' });
  expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy();
});
