import { addDays, engine, plan } from '@macrotracker/shared';
import { eq } from 'drizzle-orm';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';
import type { MacroData } from '../../src/data/macro-data';
import type * as Provider from '../../src/data/provider';
import {
  app_meta,
  goals,
  log_entries,
  programs,
  sync_state,
  targets,
  user_profile,
  weight_entries,
} from '../../src/db/schema';
import { routes } from '../../src/navigation/routes';
import { localDate } from '../../src/time';
import { openDb, startSignedIn } from '../../test/app';
import { doubleTap } from '../../test/kit';
import { type PlanSeed, planSeed, programRow, seedPlan } from '../../test/plan-rows';

/* New Program and Edit Program in the whole app, over a database in memory. */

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

/** The app's own data: what's written through it reaches its hooks, as a sync does. */
let data: MacroData | null;
jest.mock('../../src/navigation/settings-button', () => ({
  SettingsButton: function Probe() {
    data = jest.requireActual<typeof Provider>('../../src/data/provider').useMacroData();
    return null;
  },
}));

type Button = { text?: string; onPress?: () => void };
let alert: jest.SpyInstance;
beforeEach(async () => {
  global.fetch = jest.fn(() => Promise.reject(new TypeError('offline')));
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  startSignedIn(true);
  const db = await openDb();
  for (const t of [app_meta, goals, log_entries, programs, sync_state, targets, user_profile, weight_entries])
    db.delete(t).run();
});
afterEach(() => jest.restoreAllMocks());

const settle = () => act(async () => void (await jest.advanceTimersByTimeAsync(100)));
const today = () => localDate(new Date());

/** 80 kg, 2,600 kcal, losing 0.5 kg a week: the plan's table for the owner. */
const table = ({ profile, ...seed }: PlanSeed = {}): PlanSeed => ({
  profile:
    profile === null
      ? null
      : {
          birth_date: `${Number(today().slice(0, 4)) - 40}${today().slice(4)}`,
          height_cm: (2600 / 1.55 - 800 + 5 * 40 - 5) / 6.25,
          ...profile,
        },
  weights: { [today()]: 80 },
  intakes: {},
  targets: null,
  ...seed,
});

/** The app on Strategy with this account, and the flow over it. */
async function open(mode: 'new' | 'edit', seed: PlanSeed = table()) {
  await renderRouter('./app', { initialUrl: '/strategy' });
  await settle();
  await act(async () => void (await seedPlan(data!, seed)));
  await act(async () => router.push(routes.program(mode)));
  await settle();
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(button(name));
  await settle();
};
const question = (name: string) => screen.getByRole('header', { name });
/** Goes on past each of these questions. */
const next = async (...questions: string[]) => {
  for (const q of questions) {
    expect(question(q)).toBeTruthy();
    await press('Next');
  }
};
const isOff = (name: string) => button(name).props.accessibilityState.disabled as boolean;
const answer = async (text: string) => {
  const buttons = alert.mock.lastCall![2] as Button[];
  await act(async () => buttons.find((b) => b.text === text)!.onPress!());
  await settle();
};
const slide = (id: string, value: number) =>
  fireEvent(screen.getByTestId(`${id}-slider`, { includeHiddenElements: true }), 'valueChange', value);
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);

const active = async () => (await openDb()).select().from(programs).where(eq(programs.active, 1)).all();
const issued = async () => {
  const rows = (await openDb()).select().from(targets).all();
  return rows
    .filter((t) => t.reason === 'program_change')
    .sort((a, b) => a.weekday! - b.weekday!)
    .map((t) => [t.kcal, t.protein_g, t.carb_g, t.fat_g]);
};
const targetsFrom = async (date: string) =>
  (await openDb()).select().from(targets).where(eq(targets.effective_date, date)).all();
const everything = async () => {
  const db = await openDb();
  return JSON.stringify([goals, programs, targets].map((t) => db.select().from(t).all()));
};

const STYLE = 'Who decides your targets?';
const DIET = 'How do you like to eat?';
const SPLIT = 'How should your calories be split?';
const FLOOR = 'How low can your calories go?';
const TRAINING = 'What training do you do?';
const EXTRA = 'Do some days need more?';
const PROTEIN = 'How much protein do you want?';
const SHAPE = 'How should each day look?';
const ENTER = 'What are your targets?';
const READY = 'Your Program Is Ready';

const COLLABORATIVE = {
  program_style: 'collaborative',
  day_plan: JSON.stringify(Array(7).fill({ share: 1, carb: 0.5 })),
};
const day = (kcal: number, p: number, c: number, f: number) => ({
  share: 1,
  carb: 0.5,
  fixed: { kcal, p, c, f },
});
const manualProgram = (kcal = 2000.4) => ({
  program_style: 'manual',
  day_plan: JSON.stringify(Array(7).fill(day(kcal, 150, 200, 60))),
});

describe('the questions', () => {
  it('a new coached program: every question, then the week and how it was worked out', async () => {
    await open('new');
    expect(button(/^Coached/).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByLabelText('Step 1 of 6')).toBeTruthy();
    await next(STYLE);
    await press(/^Low-Carb/);
    await next(DIET, FLOOR, TRAINING, EXTRA);
    expect(question(PROTEIN)).toBeTruthy();
    expect(button('Moderate, About 144 g a day')).toBeTruthy();
    await press(/^High,/);
    await press('Start Program');
    expect(question(READY)).toBeTruthy();
    expect(screen.getByLabelText('Estimated Expenditure: 2,600 kcal a day')).toBeTruthy();
    expect(screen.getByLabelText('Average Target: 2,050 kcal a day')).toBeTruthy();
    expect(screen.getByLabelText(/, today: 2,050 kcal, 176 grams protein/)).toBeTruthy();
    const [program, ...others] = await active();
    expect(others).toEqual([]);
    expect(program!.id).not.toBe('program-1');
    expect(program).toMatchObject({
      program_style: 'coached',
      macro_style: 'low_carb',
      protein_level: 'high',
      goal_id: 'goal-1',
      day_plan: null,
    });
    expect(await issued()).toHaveLength(7);
    await press('Done');
    expect(screen).toHavePathname('/strategy');
    expect(alert).not.toHaveBeenCalled();
  });

  it('a new collaborative and a new manual program', async () => {
    await open('new');
    await press(/^Collaborative/);
    await next(STYLE, DIET, TRAINING, PROTEIN);
    expect(question(SHAPE)).toBeTruthy();
    for (let i = 0; i < 4; i++) await press('Back');
    await press(/^Manual/);
    expect(screen.getByLabelText('Step 1 of 2')).toBeTruthy();
    await next(STYLE);
    expect(question(ENTER)).toBeTruthy();
  });

  it.each([
    ['coached', {}, [DIET, FLOOR, TRAINING, EXTRA, PROTEIN]],
    ['collaborative', COLLABORATIVE, [DIET, TRAINING, PROTEIN, SHAPE]],
    ['manual', manualProgram(), [ENTER]],
  ] as const)(
    'editing a %s program leaves out the style, and saving no change writes nothing',
    async (_, program, asked) => {
      await open('edit', table({ program }));
      const before = await everything();
      await next(...asked.slice(0, -1));
      expect(question(asked.at(-1)!)).toBeTruthy();
      await press('Save');
      expect(screen).toHavePathname('/strategy');
      expect(await everything()).toBe(before);
      expect(alert).not.toHaveBeenCalled();
    },
  );

  it('the floors’ calories; None only for a program that has it', async () => {
    await open('edit');
    await next(DIET);
    expect(button('Standard, 1,500 kcal a day')).toBeTruthy();
    const low = Math.round(engine.lowFloorKcal(80)).toLocaleString('en-US');
    expect(button(`Low, ${low} kcal a day. Take care with this one.`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^None/ })).toBeNull();
  });

  it('None stays on offer after choosing another, and a standard floor is 1,200 but for men', async () => {
    await open('edit', table({ program: { calorie_floor: 'none' }, profile: { sex: 'other' } }));
    await next(DIET);
    await press('Standard, 1,200 kcal a day');
    expect(button(/^None/).props.accessibilityState).toMatchObject({ selected: false });
  });

  it('extra days: Next waits for one, and the week keeps its total', async () => {
    await open('edit');
    await next(DIET, FLOOR, TRAINING);
    await press(/^More on Some Days/);
    expect(isOff('Next')).toBe(true);
    expect(screen.getByText('The week’s total stays the same.')).toBeTruthy();
    await press('Sunday');
    await press('Saturday');
    expect(isOff('Next')).toBe(false);
    await next(EXTRA);
    await press('Save');
    const week = await issued();
    expect(week[5]).toEqual(week[6]);
    expect(week[5]![0]! / week[0]![0]!).toBeCloseTo(1.2, 2);
    expect(Math.abs(week.reduce((sum, d) => sum + d[0]!, 0) - 7 * 2050)).toBeLessThan(4);
    const [program] = await active();
    expect(program!.id).toBe('program-1');
    expect(plan.choicesOf(program!).extraDays).toEqual([5, 6]);
  });
});

describe('the owner’s table', () => {
  it.each([
    ['Low-Fat', 'high_carb', 240, 57],
    ['Low-Carb', 'low_carb', 111, 115],
    ['Keto', 'keto', 30, 150],
  ])('case 1: a new collaborative program follows %s', async (diet, code, carbs, fat) => {
    await open('new');
    await press(/^Collaborative/);
    await next(STYLE);
    await press(new RegExp(`^${diet}`));
    await next(DIET, TRAINING, PROTEIN);
    expect(button(`Monday: 2,050 kcal, 144 g protein · ${carbs} g carbs · ${fat} g fat`)).toBeTruthy();
    await press('Start Program');
    expect(await issued()).toEqual(Array(7).fill([2050, 144, carbs, fat]));
    expect((await active())[0]!.macro_style).toBe(code);
  });

  const CUSTOM = {
    macro_style: 'custom',
    diet_style: 'custom',
    custom_protein_pct: 30,
    custom_carb_pct: 40,
    custom_fat_pct: 30,
  };

  it('case 3: a custom split stays when the training changes', async () => {
    await open('edit', table({ program: CUSTOM }));
    expect(button('Custom, 30% protein, 40% carbs, 30% fat').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await next(DIET, SPLIT, FLOOR);
    await press('Lifting');
    await next(TRAINING, EXTRA);
    // The split decides the protein, so no grams that wouldn't be true.
    expect(screen.queryByText(/g a day/)).toBeNull();
    await press('Save');
    expect(await issued()).toEqual(Array(7).fill([2050, 154, 205, 68]));
    expect((await active())[0]).toMatchObject({ ...CUSTOM, training: 'lifting' });
  });

  it('a custom program switched to Collaborative and back is custom again', async () => {
    await open('new', table({ program: CUSTOM }));
    await press(/^Collaborative/);
    await next(STYLE);
    expect(screen.queryByRole('button', { name: /^Custom/ })).toBeNull();
    expect(button(/^Balanced/).props.accessibilityState).toMatchObject({ selected: true });
    await press('Back');
    await press(/^Coached/);
    await next(STYLE);
    expect(button(/^Custom/).props.accessibilityState).toMatchObject({ selected: true });
    await next(DIET, SPLIT, FLOOR, TRAINING, EXTRA);
    await press('Start Program');
    expect((await active())[0]).toMatchObject(CUSTOM);
  });

  it('a custom split is made while editing: new targets from today, and the days before keep theirs', async () => {
    const from = addDays(today(), -7);
    await open('edit', table({ weights: { [from]: 80, [today()]: 80 }, targets: from }));
    const before = await targetsFrom(from);
    expect(before).toHaveLength(7);
    await press('Custom, You choose the shares of protein, carbs and fat');
    await next(DIET);
    expect(question(SPLIT)).toBeTruthy();
    expect(screen.getByLabelText('Carbs: 40%')).toBeTruthy();
    await slide('split-protein', 40);
    await slide('split-fat', 25);
    expect(screen.getByLabelText('Carbs: 35%')).toBeTruthy();
    await next(SPLIT, FLOOR, TRAINING, EXTRA);
    await press('Save');
    expect(question(READY)).toBeTruthy();
    expect((await active())[0]).toMatchObject({
      id: 'program-1',
      macro_style: 'custom',
      custom_protein_pct: 40,
      custom_carb_pct: 35,
      custom_fat_pct: 25,
    });
    const now = await targetsFrom(today());
    expect(now).toHaveLength(7);
    expect((now[0]!.protein_g * 4) / now[0]!.kcal).toBeCloseTo(0.4, 2);
    expect(await targetsFrom(from)).toEqual(before);
  });

  it('a split’s numbers are changed, and closing asks first', async () => {
    await open('edit', table({ program: CUSTOM }));
    await next(DIET);
    await slide('split-protein', 45);
    await press('Close');
    expect(alert).toHaveBeenCalledTimes(1);
    await answer('Cancel');
    await next(SPLIT, FLOOR, TRAINING, EXTRA);
    await press('Save');
    expect((await active())[0]).toMatchObject({ custom_protein_pct: 45, custom_carb_pct: 25 });
  });

  it('turned on and off again, a split changes nothing; another diet drops it', async () => {
    await open('edit');
    await press(/^Custom/);
    await press(/^Balanced/);
    await press('Close');
    expect(alert).not.toHaveBeenCalled();
    await act(
      async () => void (await data!.write([{ table: 'programs', op: 'upsert', row: programRow(CUSTOM) }])),
    );
    await act(async () => router.push(routes.program('edit')));
    await settle();
    await press(/^Balanced/);
    await next(DIET, FLOOR, TRAINING, EXTRA);
    await press('Save');
    expect((await active())[0]).toMatchObject({ macro_style: 'balanced', custom_protein_pct: null });
  });

  it('a collaborative program says where a split of one’s own is', async () => {
    await open('edit', table({ program: COLLABORATIVE }));
    expect(screen.getByText('To set your own split, start a new coached program.')).toBeTruthy();
  });

  it('as Collaborative, a custom program is saved as Balanced', async () => {
    await open('new', table({ program: CUSTOM }));
    await press(/^Collaborative/);
    await next(STYLE, DIET, TRAINING, PROTEIN);
    await press('Start Program');
    expect((await active())[0]).toMatchObject({ macro_style: 'balanced', custom_protein_pct: null });
  });
});

describe('collaborative days', () => {
  it('one day changed keeps the week’s total and every other day’s carbs', async () => {
    await open('new');
    await press(/^Collaborative/);
    await next(STYLE, DIET, TRAINING, PROTEIN);
    await press(/^Tuesday/);
    expect(question('Tuesday')).toBeTruthy();
    expect(screen.getByTestId('day-calories').props.accessibilityValue).toEqual({ text: '2,050 kcal' });
    await slide('day-calories', 1.5);
    await slide('day-carbs', 0.8);
    // 7 × 2,050 shared as 1.5 to 6.
    expect(screen.getByTestId('day-calories').props.accessibilityValue).toEqual({ text: '2,870 kcal' });
    expect(screen.getByTestId('day-carbs').props.accessibilityValue).toEqual({ text: '80%' });
    expect(screen.getByLabelText('Protein: 144 g')).toBeTruthy();
    expect(screen.getByLabelText('Carbs: 459 g')).toBeTruthy();
    await press('Back');
    expect(question(SHAPE)).toBeTruthy();
    expect(button(/^Tuesday: 2,870 kcal/)).toBeTruthy();
    await press('Start Program');
    const days = plan.choicesOf((await active())[0]!).days!;
    expect(days.map((d) => d.calorieShare)).toEqual([1, 1.5, 1, 1, 1, 1, 1]);
    expect(days[1]!.carbShare).toBe(0.8);
    for (const i of [0, 2, 3, 4, 5, 6]) expect(days[i]!.carbShare).toBeCloseTo(0.5, 2);
    const week = await issued();
    expect(Math.abs(week.reduce((sum, d) => sum + d[0]!, 0) - 7 * 2050)).toBeLessThan(4);
  });

  it('days that were already shaped stay exactly as they’re stored', async () => {
    const stored = [0.9, 1.1, 1, 1, 1, 1, 1].map((share, i) => ({ share, carb: 0.31 + i / 100 }));
    await open('edit', table({ program: { ...COLLABORATIVE, day_plan: JSON.stringify(stored) } }));
    await next(DIET, TRAINING, PROTEIN);
    await press(/^Monday/);
    await slide('day-carbs', 0.6);
    await press('Done');
    await press('Save');
    expect(JSON.parse((await active())[0]!.day_plan!)).toEqual([
      { share: 0.9, carb: 0.6 },
      ...stored.slice(1),
    ]);
  });
});

describe('another diet after shaping days', () => {
  const RESETS = 'Choosing another diet resets the days you’ve changed.';
  const shaped = (carb: number) => JSON.stringify(Array(7).fill({ share: 1, carb }));

  it('says that it resets them, and does', async () => {
    await open('edit', table({ program: { ...COLLABORATIVE, day_plan: shaped(0.3) } }));
    expect(screen.getByText(RESETS)).toBeTruthy();
    await press(/^Keto/);
    expect(screen.queryByText(RESETS)).toBeNull();
    await next(DIET, TRAINING, PROTEIN);
    await press('Save');
    expect(await issued()).toEqual(Array(7).fill([2050, 144, 30, 150]));
  });

  it('says nothing in a program whose days weren’t changed, or with another style', async () => {
    await open('edit', table({ program: COLLABORATIVE }));
    expect(question(DIET)).toBeTruthy();
    expect(screen.queryByText(RESETS)).toBeNull();
    await open('edit');
    expect(question(DIET)).toBeTruthy();
    expect(screen.queryByText(RESETS)).toBeNull();
  });
});

describe('manual days', () => {
  const fill = async (kcal: string, p: string, c: string, f: string, unit = 'kcal') => {
    await type(`Calories (${unit})`, kcal);
    await type('Protein (g)', p);
    await type('Carbs (g)', c);
    await type('Fat (g)', f);
  };
  const openManual = async (seed?: PlanSeed) => {
    await open('new', seed);
    await press(/^Manual/);
    await next(STYLE);
  };

  it('needs all seven; Use for Every Day fills them', async () => {
    await openManual();
    expect(isOff('Start Program')).toBe(true);
    await press('Monday: Not Set');
    await fill('2100', '150', '210', '');
    await press('Done');
    expect(screen.getByText('Enter a number, or 0.')).toBeTruthy();
    await press('Back');
    // What was typed is still there.
    await press('Monday: Not Finished');
    expect(screen.getByLabelText('Protein (g)').props.value).toBe('150');
    await type('Fat (g)', '0');
    await press('Done');
    expect(button('Monday: 2,100 kcal, 150 g protein · 210 g carbs · 0 g fat')).toBeTruthy();
    expect(isOff('Start Program')).toBe(true);
    await press(/^Monday/);
    await press('Use for Every Day');
    expect(isOff('Start Program')).toBe(false);
    await press(/^Sunday: 2,100 kcal/);
    await type('Calories (kcal)', '2,500');
    await press('Done');
    await press('Start Program');
    expect(screen.getByText('You entered these targets. Check-ins don’t change them.')).toBeTruthy();
    expect(await issued()).toEqual([...Array(6).fill([2100, 150, 210, 0]), [2500, 150, 210, 0]]);
  });

  it('takes kJ and stores kcal', async () => {
    await openManual(table({ profile: { unit_energy: 'kj' } }));
    await press(/^Monday/);
    await fill('8368', '150', '200', '60', 'kJ');
    await press('Use for Every Day');
    expect(button(/^Monday: 8,368 kJ/)).toBeTruthy();
    await press('Start Program');
    for (const [kcal] of await issued()) expect(kcal).toBeCloseTo(2000, 6);
  });

  it('refuses more than 10,000 kcal and 1,000 g, in the account’s unit, and takes them exactly', async () => {
    await openManual();
    await press(/^Monday/);
    await fill('10001', '1001', '1000', '0');
    await press('Done');
    expect(screen.getByText('Enter 10,000 kcal or less.')).toBeTruthy();
    expect(screen.getByText('Enter 1,000 g or less.')).toBeTruthy();
    await fill('10000', '1000', '1000', '0');
    await press('Done');
    expect(button(/^Monday: 10,000 kcal/)).toBeTruthy();
  });

  it('says the limit in kJ, and takes it', async () => {
    await openManual(table({ profile: { unit_energy: 'kj' } }));
    await press(/^Monday/);
    await fill('41841', '1', '1', '0', 'kJ');
    await press('Done');
    expect(screen.getByText('Enter 41,840 kJ or less.')).toBeTruthy();
    await type('Calories (kJ)', '41840');
    await press('Done');
    expect(question(ENTER)).toBeTruthy();
  });

  it('an unchanged field keeps its stored number, and one typed back too', async () => {
    await open('edit', table({ program: manualProgram(2000.123456), profile: { unit_energy: 'kj' } }));
    await press(/^Monday/);
    const shown = screen.getByLabelText('Calories (kJ)').props.value as string;
    await type('Calories (kJ)', '9000');
    await type('Calories (kJ)', shown);
    await type('Protein (g)', '151');
    await press('Done');
    await press('Save');
    const week = await issued();
    expect(week[0]).toEqual([2000.123456, 151, 200, 60]);
    expect(week[1]).toEqual([2000.123456, 150, 200, 60]);
  });

  it('the same number typed another way saves nothing and closes without asking', async () => {
    await open('edit', table({ program: manualProgram(2000) }));
    const before = await everything();
    await press(/^Monday/);
    await type('Calories (kcal)', '2000.0');
    await press('Done');
    await press('Save');
    expect(screen).toHavePathname('/strategy');
    expect(alert).not.toHaveBeenCalled();
    expect(await everything()).toBe(before);
  });
});

describe('leaving and failing', () => {
  it('closing halfway asks, and writes nothing', async () => {
    await open('new');
    const before = await everything();
    await next(STYLE);
    await press('Close');
    expect(alert).toHaveBeenCalledTimes(1);
    expect(screen).toHavePathname('/program');
    await answer('Cancel');
    expect(question(DIET)).toBeTruthy();
    await press('Close');
    await answer('Discard Program');
    expect(screen).toHavePathname('/strategy');
    expect(await everything()).toBe(before);
  });

  it('closing an edit asks only when something changed', async () => {
    await open('edit');
    await next(DIET);
    await press('Close');
    expect(screen).toHavePathname('/strategy');
    expect(alert).not.toHaveBeenCalled();
    await act(async () => router.push(routes.program('edit')));
    await settle();
    await press(/^Keto/);
    await press('Close');
    await answer('Discard Changes');
    expect(screen).toHavePathname('/strategy');
    expect((await active())[0]!.macro_style).toBe('balanced');
  });

  const CHANGED = /^Your program was changed on another device/;
  it.each([
    ['replaced', { id: 'program-2', started_at: '2026-06-01T08:00:00.000Z' }],
    ['edited', { training: 'cardio' }],
  ])('a program %s on another phone meanwhile: says so and writes nothing', async (_, other) => {
    await open('edit');
    await press(/^Keto/);
    await next(DIET, FLOOR, TRAINING, EXTRA);
    await act(async () => data!.write([{ table: 'programs', op: 'upsert', row: programRow(other) }]));
    const before = await everything();
    await press('Save');
    expect(screen.getByText(CHANGED)).toBeTruthy();
    expect(question(PROTEIN)).toBeTruthy();
    expect(await everything()).toBe(before);
  });

  it('a failed save says why and keeps the choices; the next try saves once', async () => {
    await open('new');
    await press(/^Collaborative/);
    await next(STYLE);
    await press(/^Keto/);
    await next(DIET, TRAINING, PROTEIN);
    const before = await everything();
    const write = jest.spyOn(data!, 'write' as never) as unknown as jest.SpyInstance;
    write.mockRejectedValueOnce(new Error('The disk is full.'));
    await press('Start Program');
    expect(screen.getByText('The disk is full.')).toBeTruthy();
    expect(await everything()).toBe(before);
    await act(async () => doubleTap(button('Start Program')));
    await settle();
    expect(write).toHaveBeenCalledTimes(2);
    expect(question(READY)).toBeTruthy();
    expect((await active())[0]).toMatchObject({ program_style: 'collaborative', macro_style: 'keto' });
  });
});

describe('what has to come first', () => {
  it('a goal: says so and opens that flow in its place', async () => {
    await open('new', table({ goal: null, program: null }));
    expect(screen.getByText('Set a goal first. Your program follows it.')).toBeTruthy();
    await press('Set Goal');
    expect(screen).toHavePathname('/goal');
    await act(async () => router.back());
    expect(screen).toHavePathname('/strategy');
  });

  it('with a goal and no program, editing starts a new one', async () => {
    await open('edit', table({ program: null }));
    expect(question(STYLE)).toBeTruthy();
  });

  it('a program without a goal can still be edited', async () => {
    await open('edit', table({ goal: null, program: { goal_id: null } }));
    expect(question(DIET)).toBeTruthy();
  });

  it('a weigh-in, and it goes on once there is one', async () => {
    await open('new', table({ weights: {} }));
    expect(screen.getByText('Log your weight first.')).toBeTruthy();
    const { weights } = planSeed(today(), table());
    await act(async () => void (await seedPlan(data!, { ...table(), weights })));
    expect(question(STYLE)).toBeTruthy();
  });

  it('a profile', async () => {
    await open('new', table({ profile: null }));
    expect(button('Set Up')).toBeTruthy();
  });

  it('the whole account: waits, and says why the sync stopped', async () => {
    await open('new', table({ synced: false }));
    expect(screen.getByText('Your plan appears once your whole account is on this phone.')).toBeTruthy();
    expect(screen.queryByRole('header', { name: STYLE })).toBeNull();
    expect(button('Try Again')).toBeTruthy();
  });
});
