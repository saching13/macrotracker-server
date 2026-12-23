import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';
import { router } from 'expo-router';
import { act, fireEvent, screen } from 'expo-router/testing-library';
import type { MacroData } from '../../src/data/macro-data';
import { app_meta, goals, programs, sync_outbox, targets, user_profile } from '../../src/db/schema';
import { macroDomain } from '../../src/sync/domain';
import { ACCOUNT, openDb } from '../../test/app';
import { answerAlerts, button, openApp, press, seed, wait } from '../../test/log-kit';
import { dataOver, type PlanSeed, seedPlan } from '../../test/plan-rows';

/* Settings › Profile and Check-In Day in the real app. It's Tuesday, December 22, 2026. */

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

let mockPicker: { value: Date; pick: (to: Date) => void };
jest.mock('@expo/ui/community/datetime-picker', () => ({
  __esModule: true,
  default: (p: { value: Date; onValueChange: (e: unknown, d: Date) => void }) => {
    mockPicker = { value: p.value, pick: (to) => p.onValueChange({}, to) };
    return null;
  },
}));

let data: MacroData;
let db: Awaited<ReturnType<typeof openDb>>;
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 16, 20) });
  await seed();
  db = await openDb();
  const store = new SqliteStore<SyncTable>(db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  data = dataOver(db as SyncDb, store, { accountId: ACCOUNT });
});
afterEach(() => {
  data.stop();
  jest.restoreAllMocks();
});

const profile = () => db.select().from(user_profile).get();
const everythingElse = () => [goals, programs, targets, app_meta].map((t) => db.select().from(t).all());
const sent = () => db.select().from(sync_outbox).all();
const open = async (more: PlanSeed = {}) => {
  await seedPlan(data, more);
  db.delete(sync_outbox).run();
  await openApp('/settings');
};
const choose = async (name: string) => {
  await fireEvent.press(screen.getByRole('menuitem', { name }));
  await wait(50);
};
const turn = async (label: string) => {
  await fireEvent.press(screen.getByRole('radio', { name: label }));
  await wait(50);
};
const isOff = (name: string) => button(name).props.accessibilityState?.disabled === true;
const has = (label: string) => expect(screen.getByLabelText(label)).toBeTruthy();

it('correcting the height writes the profile’s row and nothing else', async () => {
  // The owner's case 2: Coached, Low-Carb, High protein, Lifting.
  await open({ program: { macro_style: 'lowCarb', protein_level: 'high', training: 'lifting' } });
  const before = profile()!;
  const others = everythingElse();
  await press('Profile');
  expect(screen).toHavePathname('/profile');
  expect(
    screen.getByText(
      'This only changes the starting estimate. Your goal, program and today’s targets stay as they are.',
    ),
  ).toBeTruthy();
  expect(isOff('Save')).toBe(true);
  await press('Height: 178 cm');
  await turn('180 cm');
  await press('Save');
  await wait(100);
  expect(screen).toHavePathname('/settings');
  expect(profile()).toEqual({ ...before, height_cm: 180 });
  expect(everythingElse()).toEqual(others);
  expect(sent().map((r) => r.tbl)).toEqual(['user_profile']);
});

it('changes the sex, the birth date and the activity', async () => {
  await open();
  await press('Profile');
  await choose('Other');
  await choose('Very Active');
  await act(async () => mockPicker.pick(new Date(1990, 1, 3, 12)));
  has('Sex: Other');
  has('Activity: Very Active');
  await press('Save');
  await wait(100);
  expect(profile()).toMatchObject({
    sex: 'other',
    activity_seed: 'very_active',
    birth_date: '1990-02-03',
    height_cm: 178,
  });
});

it('leaving with changes asks, and discarding writes nothing', async () => {
  const asked = answerAlerts('Discard Changes');
  await open();
  await press('Profile');
  await choose('Female');
  await act(async () => router.back());
  await wait(100);
  expect(asked).toEqual(['Discard Changes?']);
  expect(screen).toHavePathname('/settings');
  expect(sent()).toEqual([]);
});

it('changed and changed back is no change', async () => {
  const asked = answerAlerts('Discard Changes');
  await open();
  await press('Profile');
  await choose('Female');
  await choose('Male');
  expect(isOff('Save')).toBe(true);
  await act(async () => router.back());
  expect(asked).toEqual([]);
});

it('feet and inches for lb; a height nobody touched keeps its decimals', async () => {
  await open({ profile: { unit_mass: 'lb', height_cm: 170.5 } });
  await press('Profile');
  await press('Height: 5 ft 7 in');
  await choose('Female');
  await press('Save');
  await wait(100);
  expect(profile()).toMatchObject({ sex: 'female', height_cm: 170.5 });
  await press('Profile');
  await press('Height: 5 ft 7 in');
  await turn('9 in');
  await press('Save');
  await wait(100);
  expect(profile()!.height_cm).toBeCloseTo(175.26, 6);
});

it('shows what another app stored outside the choices, and keeps it', async () => {
  await open({ profile: { sex: 'unknown', activity_seed: 'athlete', height_cm: 100 } });
  await press('Profile');
  has('Sex: Not Set');
  has('Activity: Not Set');
  await press('Height: 100 cm');
  await turn('121 cm');
  await press('Save');
  await wait(100);
  expect(profile()).toMatchObject({ sex: 'unknown', activity_seed: 'athlete', height_cm: 121 });
});

it('an age that isn’t allowed says so and stays', async () => {
  await open();
  await press('Profile');
  await act(async () => mockPicker.pick(new Date(2020, 0, 1, 12)));
  await press('Save');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter an age between 13 and 100.');
  expect(screen).toHavePathname('/profile');
  expect(profile()).toMatchObject({ birth_date: '1988-12-15' });
});

describe('Check-In Day', () => {
  it('is changed in place', async () => {
    await open();
    has('Check-In Day: Monday');
    await choose('Friday');
    await wait(100);
    has('Check-In Day: Friday');
    expect(db.select().from(app_meta).all()).toEqual([{ key: 'targets_update_dow', value: '4' }]);
  });
});

it('without a profile there’s Set Up Your Plan instead of both', async () => {
  await open({ profile: null, goal: null, program: null, targets: null });
  expect(screen.queryByText('Profile')).toBeNull();
  expect(screen.queryByText('Check-In Day')).toBeNull();
  await press('Set Up Your Plan');
  expect(screen).toHavePathname('/setup');
});

it('before the first sync there’s neither, and a link to Profile says why', async () => {
  await openApp('/settings');
  for (const row of ['Profile', 'Check-In Day', 'Set Up Your Plan']) {
    expect(screen.queryByText(row)).toBeNull();
  }
  await act(async () => router.navigate('/profile'));
  await wait(50);
  expect(screen.getByText('Your plan appears once your whole account is on this phone.')).toBeTruthy();
});
