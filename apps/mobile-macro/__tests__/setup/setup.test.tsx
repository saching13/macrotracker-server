import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { type SyncTable, units } from '@macrotracker/shared';
import { act, fireEvent, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { AccessibilityInfo } from 'react-native';
import type { MacroData } from '../../src/data/macro-data';
import {
  goals,
  prefs,
  programs,
  sync_outbox,
  targets,
  user_profile,
  weight_entries,
} from '../../src/db/schema';
import { macroDomain } from '../../src/sync/domain';
import type * as SyncProvider from '../../src/sync/provider';
import { ACCOUNT, openDb } from '../../test/app';
import { sheetCount } from '../../test/kit';
import { answerAlerts, button, doublePress, openApp, press, seed, type, wait } from '../../test/log-kit';
import { HOME, startNetwork } from '../../test/network';
import { dataOver, markSynced, profileRow, seedPlan, upsertAll, weightRow } from '../../test/plan-rows';

/*
 * First-time setup in the real app, over a database in memory with no server.
 * It's Tuesday, December 22, 2026, 4:20 PM on a US phone.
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

let mockPicker: { value: Date; minimumDate?: Date; maximumDate?: Date; pick: (to: Date) => void };
jest.mock('@expo/ui/community/datetime-picker', () => ({
  __esModule: true,
  default: (p: {
    value: Date;
    minimumDate?: Date;
    maximumDate?: Date;
    onValueChange: (e: unknown, d: Date) => void;
  }) => {
    mockPicker = { ...p, pick: (to) => p.onValueChange({}, to) };
    return null;
  },
}));

// Saving can be made to fail, or to wait.
let mockBeforeWrite: (() => Promise<void>) | null = null;
let mockWrite: ReturnType<typeof SyncProvider.useLocalWrite>;
let mockWrites: Parameters<NonNullable<typeof mockWrite>>[0][] = [];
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
            mockWrites.push(w);
            await mockBeforeWrite?.();
            await write(w);
          }),
        [write],
      );
    },
  };
});

const TODAY = '2026-12-22';
let data: MacroData;
let db: Awaited<ReturnType<typeof openDb>>;
let n: Awaited<ReturnType<typeof startNetwork>>;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 16, 20) });
  mockBeforeWrite = null;
  mockWrites = [];
  await seed();
  // Setup opens by itself only after a sync, so there's a server until it has.
  n = await startNetwork();
  db = await openDb();
  db.delete(prefs).run();
  const store = new SqliteStore<SyncTable>(db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  data = dataOver(db as SyncDb, store, { accountId: ACCOUNT });
});
afterEach(() => {
  data.stop();
  jest.restoreAllMocks();
});

const profile = () => db.select().from(user_profile).get();
const weighIns = () => db.select().from(weight_entries).all();
const nothingSaved = () => {
  for (const t of [user_profile, weight_entries, goals, programs, targets, sync_outbox]) {
    expect(db.select().from(t).all()).toEqual([]);
  }
};
const title = (name: string) => expect(screen.getByRole('header', { name })).toBeTruthy();
const isOff = (name: string) => button(name).props.accessibilityState?.disabled === true;
const chosen = (name: RegExp) => button(name).props.accessibilityState?.selected === true;
/** A wheel's item, by what it says; every wheel's items are in view. */
const turn = async (label: string) => {
  const items = screen.getAllByRole('radio').filter((r) => r.props.children?.props?.children === label);
  await fireEvent.press(items.length > 0 ? items[0]! : screen.getByRole('radio', { name: label }));
  await wait(50);
};
const next = () => press('Continue');
/** As a change from another device: past the test's own hold on saving. */
const elsewhere = async (...writes: Parameters<NonNullable<typeof mockWrite>>[0]) => {
  await act(async () => {
    await mockWrite!(writes);
    // The app's hooks follow only its own data's writes.
    mockChanged(['user_profile', 'weight_entries']);
  });
  await wait(100);
};
let mockChanged: MacroData['changed'];
jest.mock('../../src/setup/setup-gate', () => {
  const real = jest.requireActual<{ SetupGate: () => null }>('../../src/setup/setup-gate');
  const { useMacroData } = jest.requireActual<{ useMacroData: () => MacroData | null }>(
    '../../src/data/provider',
  );
  return {
    SetupGate: () => {
      const d = useMacroData();
      if (d) mockChanged = (tables) => d.changed(tables);
      return real.SetupGate();
    },
  };
});

/** An account with nothing in it, all of it here, and setup open over the Dashboard. */
const start = async () => {
  markSynced(data);
  await openApp('/');
  expect(screen).toHavePathname('/setup');
  n.net.at.clear();
};
const birthday = async (d = new Date(1988, 11, 15, 12)) => {
  await act(async () => mockPicker.pick(d));
};
/** From Welcome to Activity, in kg. */
const toActivity = async (weight: string | null = '80') => {
  await press('Get Started');
  await press(/^Metric/);
  await next();
  await next(); // sex
  await birthday();
  await next();
  await turn('178 cm');
  await next();
  if (weight !== null) {
    await type('Weight (kg)', weight);
    await next();
  }
  title('How active are you?');
};

it('a whole run saves everything in one write, and lands on the Dashboard with targets', async () => {
  await start();
  title('Set up your daily targets');
  await press('Get Started');
  title('Which units do you use?');
  await press(/^Metric/);
  await next();
  title('What’s your sex?');
  expect(screen.getByText(/Other uses the average of the two formulas\./)).toBeTruthy();
  await press('Female');
  await next();
  title('When were you born?');
  expect(isOff('Continue')).toBe(true);
  await birthday();
  expect(screen.getByLabelText('Birth Date: Dec 15, 1988')).toBeTruthy();
  await next();
  title('How tall are you?');
  await turn('178 cm');
  await next();
  title('What do you weigh?');
  expect(isOff('Continue')).toBe(true);
  await type('Weight (kg)', '80');
  await next();
  title('How active are you?');
  await press(/^Moderately Active/);
  await next();
  title('What’s your goal?');
  await next();
  title('How fast do you want to lose?');
  for (const pace of ['0.25', '0.5', '0.75', '1']) {
    expect(button(`${pace} kg a week`)).toBeTruthy();
  }
  await press('0.75 kg a week');
  await next();
  title('How do you like to eat?');
  await press(/^High Protein/);
  nothingSaved();
  expect(mockWrites).toEqual([]);
  await press('Start Tracking');
  await wait(100);

  expect(screen).toHavePathname('/');
  expect(sheetCount()).toBe(1);
  expect(mockWrites).toHaveLength(1);
  expect(profile()).toMatchObject({
    id: 'me',
    sex: 'female',
    birth_date: '1988-12-15',
    height_cm: 178,
    activity_seed: 'moderately_active',
    unit_mass: 'kg',
    unit_energy: 'kcal',
  });
  expect(weighIns()).toMatchObject([{ local_date: TODAY, weight_kg: 80, source: 'manual' }]);
  expect(db.select().from(goals).all()).toMatchObject([
    { goal_type: 'lose', rate_value: 0.75, target_weight_kg: null, status: 'active' },
  ]);
  expect(db.select().from(programs).all()).toMatchObject([
    { program_style: 'coached', macro_style: 'balanced', protein_level: 'high', active: 1 },
  ]);
  const saved = db.select().from(targets).all();
  expect(saved.map((t) => t.weekday).sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(saved.every((t) => t.reason === 'initial' && t.effective_date === TODAY)).toBe(true);
});

it('from Settings, finishing closes that too and shows the Dashboard', async () => {
  markSynced(data);
  await openApp('/strategy');
  await press('Skip for Now');
  await act(async () => router.navigate('/settings'));
  await press('Set Up Your Plan');
  await toActivity();
  await next();
  await press('Maintain Weight');
  await next();
  await press('Start Tracking');
  await wait(100);
  expect(screen).toHavePathname('/');
  expect(sheetCount()).toBe(1);
  expect(db.select().from(goals).all()).toMatchObject([{ goal_type: 'maintain' }]);
});

it('asks for a pace only to lose or gain, and for a split only when it’s custom', async () => {
  await start();
  await toActivity();
  await next();
  await press('Maintain Weight');
  await next();
  title('How do you like to eat?');
  expect(button('Start Tracking')).toBeTruthy();
  await press('Back');
  await press('Gain Weight');
  await next();
  title('How fast do you want to gain?');
  await next();
  await press(/^Custom Split/);
  await next();
  title('How should your calories be split?');
  expect(screen.getByLabelText('Carbs: 40%')).toBeTruthy();
  const slide = async (id: string, v: number) => {
    await fireEvent(screen.getByTestId(`${id}-slider`, { includeHiddenElements: true }), 'valueChange', v);
  };
  await slide('split-protein', 45);
  await slide('split-fat', 70);
  expect(screen.getByLabelText('Protein').props.accessibilityValue).toEqual({ text: '30%' });
  expect(screen.getByLabelText('Carbs: 0%')).toBeTruthy();
  await slide('split-fat', 25);
  await press('Start Tracking');
  await wait(100);
  expect(db.select().from(programs).all()).toMatchObject([
    { macro_style: 'custom', custom_protein_pct: 30, custom_carb_pct: 45, custom_fat_pct: 25 },
  ]);
});

it('warns about a pace over 1% of body weight a week', async () => {
  const warning =
    'That’s over 1% of your body weight a week: hard to keep up, and more likely to cost muscle.';
  const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  await start();
  await toActivity('80');
  await next();
  await next();
  expect(screen.queryByText(warning)).toBeNull();
  await press('1 kg a week');
  expect(screen.getByText(warning)).toBeTruthy();
  expect(said).toHaveBeenCalledWith(warning);
});

it('warns differently about gaining fast: that isn’t what costs muscle', async () => {
  await start();
  await toActivity('80');
  await next();
  await press('Gain Weight');
  await next();
  await press('1 kg a week');
  expect(
    screen.getByText('That’s over 1% of your body weight a week: more of it is likely to be fat.'),
  ).toBeTruthy();
});

it('an account with weigh-ins isn’t asked for one, and none is added; the warning goes by the last', async () => {
  await data.write(upsertAll('weight_entries', [weightRow('2026-12-01', 90), weightRow('2026-12-20', 60)]));
  await start();
  await toActivity(null);
  await next();
  await next();
  await press('0.75 kg a week');
  expect(screen.getByText(/^That’s over 1%/)).toBeTruthy();
  await next();
  await press('Start Tracking');
  await wait(100);
  expect(weighIns()).toHaveLength(2);
  expect(db.select().from(goals).get()).toMatchObject({ start_weight_kg: 60 });
  expect(db.select().from(targets).all()).toHaveLength(7);
});

it('a weigh-in arriving on that very question moves on from it', async () => {
  await start();
  await press('Get Started');
  await next();
  await next();
  await birthday();
  await next();
  await next();
  title('What do you weigh?');
  await elsewhere(...upsertAll('weight_entries', [weightRow('2026-12-20', 82)]));
  title('How active are you?');
});

it('a US phone starts in lb, and takes a height in feet and inches', async () => {
  await start();
  await press('Get Started');
  expect(chosen(/^US/)).toBe(true);
  await press(/^Kilojoules/);
  await next();
  await next();
  await birthday();
  await next();
  expect(screen.queryByRole('radio', { name: '3 ft' })).toBeNull();
  await turn('5 ft');
  await turn('8 in');
  await turn('7 in');
  await next();
  await type('Weight (lb)', '1200');
  await next();
  title('What do you weigh?');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a weight between 44.1 and 1,102.3 lb.');
  await type('Weight (lb)', '180.5');
  expect(screen.queryByRole('alert')).toBeNull();
  await next();
  await next();
  await next();
  expect(button('1.1 lb a week')).toBeTruthy();
  await next();
  await press('Start Tracking');
  await wait(100);
  expect(profile()).toMatchObject({ unit_mass: 'lb', unit_energy: 'kj' });
  expect(profile()!.height_cm).toBeCloseTo(170.18, 6);
  expect(weighIns()[0]!.weight_kg).toBeCloseTo(units.displayToKg(180.5, 'lb'), 9);
});

it('from 6 ft 11 in to 7 ft stays within what’s allowed', async () => {
  await start();
  await press('Get Started');
  await next();
  await next();
  await birthday();
  await next();
  await turn('6 ft');
  await turn('11 in');
  await turn('7 ft');
  expect(screen.getByRole('radio', { name: '6 in' }).props.accessibilityState.checked).toBe(true);
  expect(screen.queryByRole('radio', { name: '7 in' })).toBeNull();
  expect(isOff('Continue')).toBe(false);
});

it('Back keeps every answer, and a weight typed in kg stays that weight in lb', async () => {
  await start();
  await toActivity('80');
  await press(/^Very Active/);
  await press('Back');
  expect(screen.getByLabelText('Weight (kg)').props.value).toBe('80');
  await press('Back');
  expect(screen.getByRole('radio', { name: '178 cm' }).props.accessibilityState.checked).toBe(true);
  await press('Back');
  expect(screen.getByLabelText('Birth Date: Dec 15, 1988')).toBeTruthy();
  await press('Back');
  await press('Back');
  await press(/^US/);
  for (let i = 0; i < 4; i++) await next();
  expect(screen.getByLabelText('Weight (lb)').props.value).toBe('176.37');
  await next();
  expect(chosen(/^Very Active/)).toBe(true);
});

it('a birthday has to be chosen, and be an age that’s allowed', async () => {
  await start();
  await press('Get Started');
  await next();
  await next();
  expect(mockPicker.maximumDate!.getFullYear()).toBe(2013);
  // The picker may report the day it was given.
  await act(async () => mockPicker.pick(mockPicker.value));
  expect(isOff('Continue')).toBe(true);
  await birthday(new Date(2020, 0, 1, 12));
  expect(isOff('Continue')).toBe(true);
  expect(screen.getByRole('alert')).toHaveTextContent('Enter an age between 13 and 100.');
});

describe('leaving', () => {
  it('halfway asks, and writes nothing', async () => {
    const asked = answerAlerts('Leave Setup');
    await start();
    await toActivity();
    await press('Close');
    await wait(100);
    expect(asked).toEqual(['Leave Setup?']);
    expect(screen).toHavePathname('/');
    nothingSaved();
    await wait(5000);
    expect(screen).toHavePathname('/'); // not offered again until the app is opened anew
  });

  it('staying keeps the answers', async () => {
    answerAlerts('Cancel');
    await start();
    await toActivity();
    await press('Close');
    expect(screen).toHavePathname('/setup');
    title('How active are you?');
  });

  it('killed halfway, nothing is written, and it’s offered again', async () => {
    await start();
    await toActivity();
    await screen.unmount();
    nothingSaved();
    n.net.at.set(HOME, n.home);
    await openApp('/');
    expect(screen).toHavePathname('/setup');
    title('Set up your daily targets');
  });

  it('Skip for Now is remembered, and nothing is written to the account', async () => {
    await start();
    await press('Skip for Now');
    expect(screen).toHavePathname('/');
    nothingSaved();
    await screen.unmount();
    n.net.at.set(HOME, n.home);
    await openApp('/');
    await wait(5000);
    expect(screen).toHavePathname('/');
  });
});

describe('Start Tracking', () => {
  const toEnd = async () => {
    await start();
    await toActivity();
    await next();
    await next();
    await next();
  };

  it('failing says why, keeps the answers and works the next time', async () => {
    await toEnd();
    await press(/^Keto/);
    mockBeforeWrite = () => Promise.reject(new Error('The disk is full.'));
    await press('Start Tracking');
    expect(screen.getByRole('alert')).toHaveTextContent('The disk is full.');
    expect(chosen(/^Keto/)).toBe(true);
    nothingSaved();
    mockBeforeWrite = null;
    await press('Start Tracking');
    await wait(100);
    expect(screen).toHavePathname('/');
    expect(db.select().from(programs).get()).toMatchObject({ macro_style: 'keto' });
  });

  it('two taps save once', async () => {
    await toEnd();
    await doublePress('Start Tracking');
    await wait(100);
    expect(mockWrites).toHaveLength(1);
    expect(weighIns()).toHaveLength(1);
  });

  it('a profile arriving on the last step closes it and says so', async () => {
    const said = answerAlerts('OK');
    await toEnd();
    await elsewhere(...upsertAll('user_profile', [profileRow({ height_cm: 160 })]));
    expect(said).toEqual(['This account was set up on another device.']);
    expect(screen).toHavePathname('/');
    expect(mockWrites).toEqual([]);
    expect(profile()).toMatchObject({ height_cm: 160 });
  });

  it('a profile arriving while it’s being saved is kept, and says so', async () => {
    const said = answerAlerts('OK');
    await toEnd();
    // Between the tap and the write, which then can't be made.
    mockBeforeWrite = async () => {
      await mockWrite!(upsertAll('user_profile', [profileRow({ height_cm: 160 })]));
      mockChanged(['user_profile']);
      throw new Error('This account is already set up.');
    };
    await press('Start Tracking');
    await wait(100);
    expect(said).toEqual(['This account was set up on another device.']);
    expect(screen).toHavePathname('/');
    expect(db.select().from(goals).all()).toEqual([]);
  });

  it('past midnight, everything is from the new day', async () => {
    await toEnd();
    jest.setSystemTime(new Date(2026, 11, 23, 0, 5));
    await press('Start Tracking');
    await wait(100);
    expect(weighIns()).toMatchObject([{ local_date: '2026-12-23' }]);
    expect(db.select().from(targets).get()).toMatchObject({ effective_date: '2026-12-23' });
  });
});

describe('opened by a link', () => {
  it('before the first sync says so instead of asking', async () => {
    n.net.at.clear();
    await openApp('/setup');
    expect(screen.getByText('Your plan appears once your whole account is on this phone.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get Started' })).toBeNull();
    await press('Close');
    expect(screen).toHavePathname('/');
  });

  it('with a plan already there says so', async () => {
    await seedPlan(data);
    await openApp('/setup');
    expect(screen.getByText('Your plan is already set up.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get Started' })).toBeNull();
  });
});
