import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { plan, type SyncTable, units } from '@macrotracker/shared';
import { router } from 'expo-router';
import { act, fireEvent, screen, within } from 'expo-router/testing-library';
import { AccessibilityInfo } from 'react-native';
import { goals, programs, targets } from '../../src/db/schema';
import type { MacroData } from '../../src/data/macro-data';
import { routes } from '../../src/navigation/routes';
import { macroDomain } from '../../src/sync/domain';
import type * as SyncProvider from '../../src/sync/provider';
import { energyIn } from '../../src/ui/energy';
import { fullDate } from '../../src/ui/format';
import { ACCOUNT, openDb } from '../../test/app';
import { sheetCount } from '../../test/kit';
import { answerAlerts, button, doublePress, openApp, press, seed, type, wait } from '../../test/log-kit';
import { dataOver, goalRow, type PlanSeed, profileRow, seedPlan, upsertAll } from '../../test/plan-rows';

/*
 * New Goal and Edit Goal in the real app, over a database in memory with no
 * server. It's Tuesday, December 22, 2026, 4:20 PM where the phone is, and the
 * one weigh-in makes the trend 80 kg exactly.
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

// Saving can be made to fail, and is counted.
let mockFailure: string | null = null;
let mockWrites = 0;
let mockWrite: ReturnType<typeof SyncProvider.useLocalWrite>;
jest.mock('../../src/sync/provider', () => {
  const real = jest.requireActual<typeof SyncProvider>('../../src/sync/provider');
  const { useMemo } = jest.requireActual<{ useMemo: <T>(f: () => T, deps: unknown[]) => T }>('react');
  return {
    ...real,
    useLocalWrite: () => {
      const write = real.useLocalWrite();
      mockWrite = write;
      return useMemo(
        () =>
          write &&
          (async (w: Parameters<typeof write>[0]) => {
            if (mockFailure) throw new Error(mockFailure);
            mockWrites++;
            await write(w);
          }),
        [write],
      );
    },
  };
});

const TODAY = '2026-12-22';
let data: MacroData;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 16, 20) });
  mockFailure = null;
  await seed();
  const db = (await openDb()) as SyncDb;
  const store = new SqliteStore<SyncTable>(db, macroDomain, { uuid: () => crypto.randomUUID() });
  data = dataOver(db, store, { accountId: ACCOUNT });
});
afterEach(() => jest.restoreAllMocks());

/** The app with a plan and this sheet over Strategy. */
async function open(mode: 'new' | 'edit', more: PlanSeed = {}) {
  await seedPlan(data, { weights: { [TODAY]: 80 }, intakes: null, targets: TODAY, ...more });
  await openApp('/strategy');
  await act(async () => router.push(routes.goal(mode)));
  await wait(50);
  mockWrites = 0;
}
const all = async () => {
  const db = await openDb();
  return {
    goals: db.select().from(goals).all(),
    programs: db.select().from(programs).all(),
    targets: db.select().from(targets).all(),
  };
};
const active = async () => {
  const rows = await all();
  const [goal, ...others] = rows.goals.filter((g) => g.status === 'active');
  expect(others).toEqual([]);
  return { goal: goal!, program: rows.programs.find((p) => p.active === 1), targets: rows.targets };
};
const estimate = () =>
  plan.replayRows(
    {
      profile: profileRow(),
      goals: [],
      programs: [],
      latestTargets: null,
      weights: { [TODAY]: 80 },
      intakes: {},
      partialDays: new Set(),
      checkInDow: 0,
    },
    TODAY,
  )!.estimate;

const shows = (t: string | RegExp) => screen.queryAllByText(t).length > 0;
const isOff = (name: string) => button(name).props.accessibilityState?.disabled === true;
const step = () => screen.getByLabelText(/^Step \d of \d$/).props.accessibilityLabel as string;
const wheel = (label: string) => screen.getByLabelText(label);
const wheelText = (label: string) => wheel(label).props.accessibilityValue.text as string;
async function turn(label: string, to: string) {
  await fireEvent.press(within(wheel(label)).getByText(to));
  await wait(20);
}
const slider = () => screen.getByTestId('pace-slider', { includeHiddenElements: true });
async function slide(to: number) {
  await fireEvent(slider(), 'valueChange', to);
  await wait(20);
}

describe('New Goal', () => {
  it('to lose: type, target, pace, summary, done', async () => {
    await open('new');
    expect(screen.getByRole('header', { name: 'What’s your goal?' })).toBeTruthy();
    expect(isOff('Next')).toBe(true);
    await press('Lose Weight');
    expect(step()).toBe('Step 1 of 5');
    await press('Next');
    expect(shows('Your trend weight is 80.0 kg.')).toBe(true);
    expect([wheelText('Kilograms'), wheelText('Tenths')]).toEqual(['74', '.4']);
    await turn('Kilograms', '75');
    await turn('Tenths', '.5');
    await press('Next');
    expect(screen.getByRole('header', { name: 'How fast do you want to lose weight?' })).toBeTruthy();
    expect(slider().props).toMatchObject({ value: 0.005, minimumValue: 0.0005, maximumValue: 0.015 });
    await slide(0.0075);
    expect(screen.getByLabelText('Pace').props.accessibilityValue.text).toBe('0.6 kg a week');
    expect(shows('0.75% of body weight')).toBe(true);
    await press('Next');
    expect(step()).toBe('Step 4 of 5');
    expect(screen.getByLabelText('Target: 75.5 kg')).toBeTruthy();
    expect((await all()).goals).toHaveLength(1);
    await press('Set Goal');
    expect(screen.getByRole('header', { name: 'Your goal is set' })).toBeTruthy();
    expect(step()).toBe('Step 5 of 5');
    const now = await active();
    expect(now.goal).toMatchObject({
      goal_type: 'lose',
      start_date: TODAY,
      start_weight_kg: 80,
      target_weight_kg: 75.5,
      rate_unit: 'mass_per_week',
    });
    expect(now.goal.rate_value).toBeCloseTo(0.6, 9);
    expect(now.program).toMatchObject({ goal_id: now.goal.id, goal_type: 'lose' });
    expect(now.targets.every((t) => t.reason === 'goal_change')).toBe(true);
    expect((await all()).goals.find((g) => g.id === 'goal-1')?.status).toBe('archived');
    // Saved: nothing to ask about.
    const titles = answerAlerts('Cancel');
    await press('Done');
    expect(titles).toEqual([]);
    expect(screen).toHavePathname('/strategy');
  });

  it('to gain has its own limits and saves what was offered', async () => {
    await open('new');
    await press('Gain Weight');
    await press('Next');
    expect([wheelText('Kilograms'), wheelText('Tenths')]).toEqual(['84', '.0']);
    await press('Next');
    expect(screen.getByRole('header', { name: 'How fast do you want to gain weight?' })).toBeTruthy();
    expect(slider().props.maximumValue).toBe(0.01);
    await press('Next');
    await press('Set Goal');
    expect((await active()).goal).toMatchObject({ goal_type: 'gain', target_weight_kg: 84, rate_value: 0.4 });
  });

  it('to maintain: the weight, the calories it moves between, what it does, and no pace', async () => {
    await open('new');
    await press('Maintain Weight');
    expect(step()).toBe('Step 1 of 4');
    await press('Next');
    expect(screen.getByRole('header', { name: 'What weight do you want to stay at?' })).toBeTruthy();
    const { expenditureKcal } = estimate();
    const swing = (0.0015 * 80 * 7700) / 7;
    const near = (kcal: number) => energyIn('kcal').format(Math.round(kcal / 50) * 50);
    expect(
      screen.getByLabelText(
        `Calories a Day: ${near(expenditureKcal - swing)} – ${near(expenditureKcal + swing)} kcal`,
      ),
    ).toBeTruthy();
    expect(shows(/^Your calories don’t stay at one number\./)).toBe(true);
    await turn('Kilograms', '78');
    await press('Next');
    expect(step()).toBe('Step 3 of 4');
    expect(screen.getByLabelText('Weight: 78.0 kg')).toBeTruthy();
    expect(screen.getByLabelText('Range: 77.3 – 78.7 kg')).toBeTruthy();
    expect(screen.getByLabelText('At First: Lose slowly')).toBeTruthy();
    await press('Set Goal');
    expect((await active()).goal).toMatchObject({
      goal_type: 'maintain',
      target_weight_kg: 78,
      rate_value: 0,
    });
  });

  it('changing the type starts the target and the pace again', async () => {
    await open('new');
    await press('Lose Weight');
    await press('Next');
    await turn('Kilograms', '60');
    await press('Next');
    await slide(0.015);
    await press('Back');
    await press('Back');
    // The same type again keeps them.
    await press('Lose Weight');
    await press('Next');
    expect(wheelText('Kilograms')).toBe('60');
    await press('Back');
    await press('Gain Weight');
    await press('Next');
    expect(wheelText('Kilograms')).toBe('84');
    await press('Next');
    expect(slider().props.value).toBe(0.005);
  });

  it('says how the pace compares', async () => {
    await open('new');
    await press('Lose Weight');
    await press('Next');
    await press('Next');
    expect(shows('In the recommended range')).toBe(true);
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    await slide(0.0105);
    const fast = 'Faster than recommended: harder to keep up, and more likely to cost muscle';
    expect(shows(fast)).toBe(true);
    expect(say).toHaveBeenLastCalledWith(fast);
    await slide(0.002);
    expect(shows('Slower than most people choose. That’s fine.')).toBe(true);
    await press('Back');
    await press('Back');
    await press('Gain Weight');
    await press('Next');
    await press('Next');
    await slide(0.0055);
    expect(shows('Faster than recommended: harder to keep up, with more fat gain')).toBe(true);
  });

  it('won’t go on with a target on the wrong side of the trend, in pounds', async () => {
    await open('new', { profile: { unit_mass: 'lb' } });
    await press('Lose Weight');
    await press('Next');
    expect(shows('Your trend weight is 176.4 lb.')).toBe(true);
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    await turn('Pounds', '180');
    const why = 'To lose weight, choose a target below your trend weight, 176.4 lb.';
    expect(shows(why)).toBe(true);
    expect(say).toHaveBeenLastCalledWith(why);
    expect(isOff('Next')).toBe(true);
    await turn('Pounds', '165');
    await turn('Tenths', '.3');
    expect(shows(why)).toBe(false);
    await press('Next');
    await press('Next');
    expect(screen.getByLabelText('Target: 165.3 lb')).toBeTruthy();
    expect(screen.queryByLabelText(/\bkg\b/)).toBeNull();
    expect(screen.queryByText(/\bkg\b/)).toBeNull();
    await press('Set Goal');
    expect((await active()).goal.target_weight_kg).toBeCloseTo(units.displayToKg(165.3, 'lb'), 9);
  });

  it('gaining needs a target above the trend', async () => {
    await open('new');
    await press('Gain Weight');
    await press('Next');
    await turn('Kilograms', '79');
    expect(shows('To gain weight, choose a target above your trend weight, 80.0 kg.')).toBe(true);
    expect(isOff('Next')).toBe(true);
  });

  it('keeps the target between 30 and 250 kg, or 66 and 550 lb', async () => {
    await open('new');
    await press('Maintain Weight');
    await press('Next');
    const items = (label: string) => within(wheel(label)).getAllByRole('radio').length;
    expect([items('Kilograms'), items('Tenths')]).toEqual([221, 10]);
    await turn('Tenths', '.5');
    await turn('Kilograms', '250');
    expect(shows('Choose a target between 30 and 250 kg.')).toBe(true);
    expect(isOff('Next')).toBe(true);
    // Another device's change of units arrives.
    await act(() => mockWrite!(upsertAll('user_profile', [profileRow({ unit_mass: 'lb' })])));
    await wait(50);
    await turn('Pounds', '550');
    await turn('Tenths', '.0');
    expect(isOff('Next')).toBe(false);
    await turn('Pounds', '66');
    expect(isOff('Next')).toBe(false);
  });

  it.each(['kcal', 'kj'])('the summary has the forecast’s finish and calories, in %s', async (unit) => {
    await open('new', { profile: { unit_energy: unit } });
    await press('Lose Weight');
    await press('Next');
    await turn('Kilograms', '76');
    await press('Next');
    await press('Next');
    const { expenditureKcal } = estimate();
    const forecast = plan.goalForecast(
      { type: 'lose', targetKg: 76.4, rateKg: 0.4 },
      { trendKg: 80, expenditureKcal, today: TODAY },
    );
    const energy = energyIn(unit);
    expect(screen.getByLabelText('Rate: 0.4 kg a week, 0.5% of body weight')).toBeTruthy();
    expect(screen.getByLabelText(`Estimated Finish: ${fullDate(forecast.finish!)}`)).toBeTruthy();
    expect(
      screen.getByLabelText(`Starting Calories: ${energy.format(forecast.dailyKcal)} ${energy.unit} a day`),
    ).toBeTruthy();
  });

  it('closing halfway asks, and writes nothing', async () => {
    await open('new');
    const before = await all();
    await press('Lose Weight');
    await press('Next');
    const titles = answerAlerts('Cancel');
    await press('Close');
    expect(titles).toEqual(['Discard Changes?']);
    expect(wheelText('Kilograms')).toBe('74');
    jest.restoreAllMocks();
    answerAlerts('Discard Changes');
    await press('Close');
    expect(screen).toHavePathname('/strategy');
    expect(await all()).toEqual(before);
    expect(mockWrites).toBe(0);
  });

  it('closing before choosing anything doesn’t ask', async () => {
    await open('new');
    const titles = answerAlerts('Cancel');
    await press('Close');
    expect(titles).toEqual([]);
    expect(screen).toHavePathname('/strategy');
  });

  it('a failed save stays on the summary with the choices, and can be tried again', async () => {
    await open('new');
    const before = await all();
    await press('Lose Weight');
    await press('Next');
    await press('Next');
    await press('Next');
    mockFailure = 'The phone is out of space.';
    await press('Set Goal');
    expect(shows('The phone is out of space.')).toBe(true);
    expect(screen.getByLabelText('Target: 74.4 kg')).toBeTruthy();
    expect(await all()).toEqual(before);
    await press('Back');
    expect(shows('The phone is out of space.')).toBe(false);
    await press('Next');
    mockFailure = null;
    await doublePress('Set Goal');
    expect(shows('Your goal is set')).toBe(true);
    expect(mockWrites).toBe(1);
  });

  it('saves the day at the tap, past midnight', async () => {
    await open('new');
    await press('Maintain Weight');
    await press('Next');
    await press('Next');
    await act(async () => jest.setSystemTime(new Date(2026, 11, 23, 0, 0, 5)));
    await press('Set Goal');
    expect((await active()).goal.start_date).toBe('2026-12-23');
  });

  const toDone = async (more: PlanSeed = {}) => {
    await open('new', more);
    await press('Maintain Weight');
    await press('Next');
    await press('Next');
    await press('Set Goal');
  };

  it('goes on to a new program in the same place', async () => {
    await toDone();
    expect(sheetCount()).toBe(2);
    await doublePress('Set New Program');
    expect(screen).toHavePathname('/program');
    expect(sheetCount()).toBe(2);
  });

  it('without a program, offers only to set one', async () => {
    await toDone({ program: null, targets: null });
    expect(shows('Your goal is set')).toBe(true);
    expect(button('Set New Program')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });
});

describe('Edit Goal', () => {
  it('starts at the target, and says a new goal is the way to change the type', async () => {
    await open('edit');
    expect(step()).toBe('Step 1 of 3');
    expect([wheelText('Kilograms'), wheelText('Tenths')]).toEqual(['74', '.0']);
    expect(shows('Your trend weight is 80.0 kg. To maintain or gain weight, set a new goal instead.')).toBe(
      true,
    );
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('0.5 kg a week at 80 kg opens at 0.625%', async () => {
    await open('edit');
    await press('Next');
    expect(slider().props.value).toBe(0.00625);
    expect(shows('0.625% of body weight')).toBe(true);
    expect(screen.getByLabelText('Pace').props.accessibilityValue.text).toBe('0.5 kg a week');
  });

  it('changing only the target leaves the rate bit for bit', async () => {
    const rate = 1.1 / units.LB_PER_KG;
    await open('edit', { goal: { rate_value: rate } });
    await turn('Kilograms', '72');
    await press('Next');
    await press('Next');
    await press('Save');
    expect(screen).toHavePathname('/strategy');
    const { goal, program } = await active();
    expect(goal).toEqual(goalRow({ target_weight_kg: 72, rate_value: rate }));
    expect(program!.rate_value).toBe(rate);
    expect(mockWrites).toBe(1);
  });

  it('changing only the pace leaves the target bit for bit', async () => {
    const target = 163.4 / units.LB_PER_KG;
    await open('edit', { goal: { target_weight_kg: target }, profile: { unit_mass: 'lb' } });
    await press('Next');
    await slide(0.0065);
    await press('Next');
    await press('Save');
    const { goal } = await active();
    expect(goal.target_weight_kg).toBe(target);
    expect(goal.rate_value).toBeCloseTo(0.52, 9);
  });

  it('opening then saving with nothing changed writes nothing', async () => {
    // Not a whole tenth, so what the wheels show isn't what's stored.
    await open('edit', { goal: { target_weight_kg: 74.0321, rate_value: 0.75, rate_unit: 'pct_per_week' } });
    const before = await all();
    await turn('Kilograms', '70');
    await turn('Kilograms', '74');
    await press('Next');
    expect(slider().props.value).toBeCloseTo(0.0075, 12);
    await press('Next');
    const titles = answerAlerts('Cancel');
    await press('Save');
    expect(titles).toEqual([]);
    expect(screen).toHavePathname('/strategy');
    expect(mockWrites).toBe(0);
    expect(await all()).toEqual(before);
  });

  it('closing asks only when something changed', async () => {
    await open('edit');
    await turn('Kilograms', '70');
    const titles = answerAlerts('Cancel');
    await press('Close');
    expect(titles).toEqual(['Discard Changes?']);
    await turn('Kilograms', '74');
    await press('Close');
    expect(titles).toHaveLength(1);
    expect(screen).toHavePathname('/strategy');
  });

  it('a goal without a target gets the one that’s shown', async () => {
    await open('edit', { goal: { target_weight_kg: null } });
    expect([wheelText('Kilograms'), wheelText('Tenths')]).toEqual(['74', '.4']);
    await press('Next');
    await press('Next');
    expect(screen.getByLabelText('Target: 74.4 kg')).toBeTruthy();
    await press('Save');
    expect((await active()).goal).toEqual(goalRow({ target_weight_kg: 74.4 }));
  });

  it('a goal without a target can stay without one: only the pace changes', async () => {
    await open('edit', { goal: { target_weight_kg: null } });
    await press('Continue Without a Target');
    await slide(0.01);
    await press('Next');
    expect(screen.queryByLabelText(/^Target/)).toBeNull();
    expect(screen.queryByLabelText(/^Estimated Finish/)).toBeNull();
    await press('Save');
    const { goal } = await active();
    expect(goal!.target_weight_kg).toBeNull();
    expect(goal!.rate_value).not.toBe(0.5);
  });

  it('looking through a goal without a target changes nothing', async () => {
    await open('edit', { goal: { target_weight_kg: null } });
    const before = await active();
    await press('Continue Without a Target');
    await press('Next');
    await press('Save');
    expect(await active()).toEqual(before);
  });

  it('a goal with a target isn’t offered that', async () => {
    await open('edit');
    expect(screen.queryByText('Continue Without a Target')).toBeNull();
  });

  it('a reached goal’s pace can change without another target', async () => {
    await open('edit', { goal: { target_weight_kg: 90 } });
    expect(screen.getByRole('alert')).toBeTruthy();
    await press('Next');
    expect(step()).toBe('Step 2 of 3');
  });

  it('a maintenance goal has no pace', async () => {
    await open('edit', { goal: { goal_type: 'maintain', target_weight_kg: 80, rate_value: 0 } });
    expect(step()).toBe('Step 1 of 2');
    await turn('Kilograms', '82');
    await press('Next');
    expect(screen.getByLabelText('At First: Gain slowly')).toBeTruthy();
    await press('Save');
    expect((await active()).goal).toMatchObject({ target_weight_kg: 82, rate_value: 0 });
  });

  it('keeps a pace over the limit unless it’s moved', async () => {
    await open('edit', { goal: { rate_value: 1.5 } });
    await press('Next');
    expect(shows('1.875% of body weight')).toBe(true);
    await press('Next');
    await press('Save');
    expect(mockWrites).toBe(0);
  });

  it('says when the goal was archived on another phone', async () => {
    await open('edit');
    await turn('Kilograms', '70');
    await act(() =>
      mockWrite!(
        upsertAll('goals', [
          goalRow({ status: 'archived', ended_at: '2026-12-22T15:00:00.000Z' }),
          goalRow({ id: 'goal-2', target_weight_kg: 60, created_at: '2026-12-22T15:00:00.000Z' }),
        ]),
      ),
    );
    await wait(50);
    expect(shows('This is no longer your current goal. It was changed on another device.')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    const titles = answerAlerts('Cancel');
    await press('Close');
    expect(titles).toEqual([]);
    expect(screen).toHavePathname('/strategy');
    expect((await active()).goal.target_weight_kg).toBe(60);
  });

  it('without a goal offers a new one', async () => {
    await open('edit', { goal: null, program: null, targets: null });
    expect(shows('You don’t have a goal yet.')).toBe(true);
    await press('New Goal');
    expect(screen.getByRole('header', { name: 'What’s your goal?' })).toBeTruthy();
    expect(sheetCount()).toBe(2);
  });
});

describe('before there’s enough to go on', () => {
  it('without a weigh-in, Log Weight comes first, and then the flow', async () => {
    await open('new', { weights: null, targets: null });
    expect(shows('Log your weight first')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    await press('Log Weight');
    expect(screen).toHavePathname('/log-weight');
    await type(/^Weight \(/, '80');
    await press('Save');
    expect(screen).toHavePathname('/goal');
    expect(screen.getByRole('header', { name: 'What’s your goal?' })).toBeTruthy();
  });

  it('without a profile offers setup', async () => {
    await open('new', { profile: null, goal: null, program: null, targets: null });
    await press(/^Set Up Your Plan/);
    expect(screen).toHavePathname('/setup');
  });

  it.each(['new', 'edit'] as const)('before the first sync, %s says so and can be closed', async (mode) => {
    await open(mode, { synced: false });
    expect(shows('Your plan appears once your whole account is on this phone.')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    await press('Close');
    expect(screen).toHavePathname('/strategy');
  });
});
