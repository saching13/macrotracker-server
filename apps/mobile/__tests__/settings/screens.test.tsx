import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert, Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AccountScreen } from '../../src/settings/account-screen';
import { GoalWeightScreen } from '../../src/settings/goal-weight-screen';
import { currentPick, finishPick } from '../../src/exercises/pick';
import { GymEditScreen } from '../../src/settings/gym-edit';
import { GymsScreen } from '../../src/settings/gyms-screen';
import { LicensesScreen } from '../../src/settings/licenses-screen';
import { settingsBase } from '../../src/settings/settings';
import { SettingsScreen } from '../../src/settings/settings-screen';
import type { SyncStatusProps } from '../../src/sync/sync-status';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/* The Settings sheet's screens on a real local database; the navigator is a stub. */

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockGuard: { on: boolean; leave: (e: { repeat: () => void }) => void };
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ navigate: mockPush, push: mockPush, back: mockBack, canGoBack: () => true }),
  usePreventRemove: (on: boolean, leave: (e: { repeat: () => void }) => void) => {
    mockGuard = { on, leave };
  },
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));

const mockSignOut = jest.fn(() => Promise.resolve());
jest.mock('../../src/session', () => ({
  useSession: () => ({ serverUrl: 'http://100.64.0.7:8080', email: 'me@example.com', signOut: mockSignOut }),
}));

let mockSync: SyncStatusProps;
jest.mock('../../src/sync/provider', () => ({ useSyncStatus: () => mockSync }));

let mockLive: LiveWorkout | null = null;
jest.mock('../../src/workout/provider', () => {
  const { useSyncExternalStore } = jest.requireActual<{ useSyncExternalStore: typeof UseStore }>('react');
  const none = () => () => undefined;
  return {
    useLiveWorkout: () => ({
      live: mockLive,
      snap: useSyncExternalStore(mockLive?.subscribe ?? none, mockLive?.getSnapshot ?? (() => null)),
    }),
  };
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: ReactNode) => render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
const button = (name: string) => screen.getByRole('button', { name });
const choose = (name: string) => fireEvent.press(screen.getByRole('menuitem', { name }));

let p: WorkoutPhone;
const snap = () => p.live.getSnapshot();
/** What the system's confirmation is answered with. */
let answer: 'cancel' | 'action';
let alert: jest.SpyInstance;

beforeEach(async () => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockSignOut.mockClear();
  mockSync = {
    phase: 'idle',
    lastSyncedAt: '2026-12-01T08:00:00Z',
    pending: 0,
    rejected: 0,
    error: null,
    retryAt: null,
    available: true,
    dbError: null,
    syncNow: jest.fn(),
    resetLocal: jest.fn(async () => undefined),
  };
  answer = 'action';
  alert = jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_t, _m, b) =>
      b?.find((x) => (x.style === 'cancel') === (answer === 'cancel'))?.onPress?.(),
    );
  p = await workoutPhone(new ManualClock(), { localDate: '2026-12-01' });
  await p.seed(libraryAndRoutine());
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});

const settings = (row: object): LocalWrite =>
  ({
    table: 'fit_settings',
    op: 'upsert',
    row: {
      ...settingsBase(null),
      ...row,
    },
  }) as LocalWrite;

describe('Settings', () => {
  it('switches to lb, and the rounding step follows', async () => {
    await show(<SettingsScreen />);
    expect(screen.getByLabelText('Weight: kg')).toBeTruthy();
    await choose('lb');
    await flush();
    expect(snap().settings).toMatchObject({ unit_weight: 'lb' });
    expect(screen.getByLabelText('Round Targets To: 5 lb')).toBeTruthy();
  });

  it('shows a stored step that isn’t one of the choices, and still offers them all', async () => {
    await p.seed([settings({ unit_weight: 'lb', weight_step: 1.25, weight_step_unit: 'kg' })]);
    await p.live.load();
    await show(<SettingsScreen />);
    expect(screen.getByLabelText('Round Targets To: 1.25 kg')).toBeTruthy();
    for (const s of ['1 lb', '2.5 lb', '5 lb', '10 lb']) {
      expect(screen.getByRole('menuitem', { name: s })).toBeTruthy();
    }
    await choose('10 lb');
    await flush();
    expect(snap().settings).toMatchObject({ weight_step: 10, weight_step_unit: 'lb' });
  });

  it('turns one module off and keeps the others', async () => {
    await p.seed([settings({ modules: { cardio: false, body: true } })]);
    await p.live.load();
    await show(<SettingsScreen />);
    await fireEvent(screen.getByRole('switch', { name: 'Progress Photos' }), 'valueChange', false);
    await flush();
    expect(snap().settings!.modules).toMatchObject({ cardio: false, body: true, photos: false });
  });

  it('two quick changes both stick', async () => {
    // A slow disk: the second change comes before the first is written and read back.
    const save = p.live.save.bind(p.live);
    jest.spyOn(p.live, 'save').mockImplementation(async (w) => {
      await new Promise((r) => setTimeout(r, 30));
      return save(w);
    });
    await show(<SettingsScreen />);
    await choose('lb');
    await fireEvent(screen.getByRole('switch', { name: 'Cardio' }), 'valueChange', false);
    expect(snap().settings?.unit_weight ?? 'kg').toBe('kg');
    await waitFor(
      () => expect(snap().settings).toMatchObject({ unit_weight: 'lb', modules: { cardio: false } }),
      { timeout: 4000 },
    );
  });

  it('says so when a change couldn’t be saved', async () => {
    jest.spyOn(p.live, 'save').mockRejectedValue(new Error('The disk is full'));
    await show(<SettingsScreen />);
    await choose('mi');
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('The disk is full');
  });

  it('picks the default rest, and shows one set elsewhere', async () => {
    await p.seed([settings({ default_rest_seconds: 75 })]);
    await p.live.load();
    await show(<SettingsScreen />);
    expect(screen.getByLabelText('Default Rest: 1:15')).toBeTruthy();
    await choose('2:00');
    await flush();
    expect(snap().prefs.defaultRestSeconds).toBe(120);
  });

  it('opens account, gyms, goal weight and licenses, and import and export on the web', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await show(<SettingsScreen />);
    await fireEvent.press(button('me@example.com, Up to date'));
    await fireEvent.press(button('Active Gym: None'));
    await fireEvent.press(button('Gyms and Plates: None'));
    await fireEvent.press(button('Goal Weight: Not set'));
    await fireEvent.press(screen.getByTestId('settings-licenses'));
    expect(mockPush.mock.calls.flat()).toEqual(['/account', '/gyms', '/gyms', '/goal-weight', '/licenses']);
    await fireEvent.press(screen.getByTestId('settings-import'));
    await fireEvent.press(screen.getByTestId('settings-export'));
    expect(openURL.mock.calls.flat()).toEqual(Array(2).fill('http://100.64.0.7:8080/fitness/import'));
    expect(screen.getByTestId('settings-version')).toBeTruthy();
  });

  it('still reaches the account when the local database can’t open', async () => {
    mockLive = null;
    mockSync = { ...mockSync, available: false, dbError: 'no such module' };
    await show(<SettingsScreen />);
    await fireEvent.press(button('me@example.com, Sync unavailable'));
    expect(mockPush).toHaveBeenCalledWith('/account');
    expect(screen.getByTestId('settings-version')).toBeTruthy();
  });
});

describe('Goal weight', () => {
  it('saves a range, and explains what it can’t read', async () => {
    await show(<GoalWeightScreen />);
    await fireEvent.changeText(screen.getByLabelText('From'), 'abc');
    await fireEvent.press(button('Save'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a weight, or leave it empty');
    expect(snap().settings).toMatchObject({ goal_weight_min_kg: null, goal_weight_max_kg: null });
    await fireEvent.changeText(screen.getByLabelText('From'), '80');
    await fireEvent.changeText(screen.getByLabelText('To'), '75');
    await fireEvent.press(button('Save'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('The goal’s low end is above its high end');
    expect(mockBack).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText('To'), '82');
    await fireEvent.press(button('Save'));
    await flush();
    expect(snap().prefs.goalWeightKg).toEqual({ min: 80, max: 82 });
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});

describe('Gyms', () => {
  it('adds a gym (active at once), picks another, and deletes it', async () => {
    const editor = await show(<GymEditScreen id="new" />);
    expect(mockGuard.on).toBe(false);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Basement');
    await fireEvent.press(screen.getByLabelText('Remove plate 7'));
    expect(mockGuard.on).toBe(true);
    await fireEvent.press(button('Save'));
    await flush();
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
    const [gym] = snap().gyms;
    expect(gym).toMatchObject({ name: 'Basement', unit: 'kg' });
    expect(gym!.plates.map((x) => x.weight)).toEqual([25, 20, 15, 10, 5, 2.5]);
    expect(snap().prefs.gymId).toBe(gym!.id);
    await editor.unmount();

    const list = await show(<GymsScreen />);
    expect(screen.getByRole('button', { name: /^Basement: Active/ })).toBeTruthy();
    await fireEvent.press(button('Add Gym'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/gyms/[id]', params: { id: 'new' } });
    await list.unmount();

    const sheet = await show(<SettingsScreen />);
    expect(screen.getByLabelText('Active Gym: Basement')).toBeTruthy();
    await choose('No Gym');
    await flush();
    expect(snap().prefs.gymId).toBeNull();
    await sheet.unmount();

    await show(<GymEditScreen id={gym!.id} />);
    answer = 'cancel';
    await fireEvent.press(button('Delete Gym'));
    await flush();
    expect(snap().gyms).toHaveLength(1);
    answer = 'action';
    await fireEvent.press(button('Delete Gym'));
    await flush();
    expect(snap().gyms).toEqual([]);
  });

  it('lists an exercise for a machine from the picker, which leaves out those listed', async () => {
    await show(<GymEditScreen id="new" />);
    await fireEvent.press(button('Add Machine'));
    const list = () => fireEvent.press(screen.getAllByRole('button', { name: 'List an exercise' }).at(-1)!);
    await list();
    expect(mockPush).toHaveBeenLastCalledWith('/pick-exercise');
    await act(() => finishPick(IDS.row));
    expect(button('Unlist Seated Row (Machine)')).toBeTruthy();
    await list();
    expect(currentPick()!.exclude).toEqual(new Set([IDS.row]));
    await act(() => finishPick(IDS.plank));
    expect(button('Unlist Plank')).toBeTruthy();
  });

  it('asks before throwing away changes', async () => {
    await show(<GymEditScreen id="new" />);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Basement');
    const repeat = jest.fn();
    answer = 'cancel';
    await act(async () => mockGuard.leave({ repeat }));
    expect(repeat).not.toHaveBeenCalled();
    answer = 'action';
    await act(async () => mockGuard.leave({ repeat }));
    expect(repeat).toHaveBeenCalledTimes(1);
    expect(mockGuard.on).toBe(false);
  });
});

describe('Account', () => {
  it('signs out at once when everything is synced', async () => {
    await show(<AccountScreen />);
    expect(screen.getByTestId('settings-email')).toBeTruthy();
    expect(screen.getByLabelText('Server: http://100.64.0.7:8080')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('settings-sign-out'));
    await flush();
    expect(alert).not.toHaveBeenCalled();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  it('asks first when changes haven’t synced', async () => {
    mockSync = { ...mockSync, pending: 3 };
    await show(<AccountScreen />);
    answer = 'cancel';
    await fireEvent.press(screen.getByTestId('settings-sign-out'));
    await flush();
    expect(alert.mock.calls[0]![1]).toMatch(/^3 changes haven’t synced/);
    expect(mockSignOut).not.toHaveBeenCalled();
    answer = 'action';
    await fireEvent.press(screen.getByTestId('settings-sign-out'));
    await flush();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });
});

it('Licenses reads each entry as one element', async () => {
  await show(<LicensesScreen />);
  expect(screen.getByLabelText(/^Figtree, SIL Open Font License 1\.1\. /)).toBeTruthy();
  expect(screen.getByTestId('ofl-text')).toBeTruthy();
});
