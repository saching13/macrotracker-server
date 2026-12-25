import { act, fireEvent, screen } from 'expo-router/testing-library';
import { AppState, type AppStateStatus, Linking } from 'react-native';
import { deletePref, readReminders, writePref } from '../../src/prefs/prefs';
import { openDb } from '../../test/app';
import { openApp, press, seed, wait } from '../../test/log-kit';
import type * as LogKit from '../../test/log-kit';
import { phone } from '../../test/reminder-device';

/* Settings › Reminders, in the whole app. */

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
jest.mock('@expo/ui/community/datetime-picker', () => ({
  __esModule: true,
  default: jest.requireActual<typeof LogKit>('../../test/log-kit').DateTimePicker,
}));

let db: Awaited<ReturnType<typeof openDb>>;
let onState: ((s: AppStateStatus) => void)[] = [];
beforeEach(async () => {
  phone.reset();
  await seed();
  db = await openDb();
  deletePref(db, 'reminders');
  onState = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
    onState.push(fn);
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => jest.restoreAllMocks());

const isOn = (title: string) => screen.getByRole('switch', { name: title }).props.value as boolean;
const turn = async (title: string, on: boolean) => {
  await fireEvent(screen.getByRole('switch', { name: title }), 'valueChange', on);
  await wait(0);
};

it('turning one on asks first, then plans it at 8 PM; the time can be changed', async () => {
  await openApp('/reminders');
  expect(phone.asked).toBe(0);
  expect(isOn('Log Your Food')).toBe(false);
  await turn('Log Your Food', true);
  expect(phone.asked).toBe(1);
  expect(isOn('Log Your Food')).toBe(true);
  expect(phone.planned.get('daily')).toMatchObject({ time: '20:00' });

  await press('Time: 8:00 PM');
  await fireEvent.press(screen.getByLabelText('wheels'));
  await press('Done');
  expect(screen.getByLabelText('Time: 6:45 PM')).toBeTruthy();
  expect(phone.planned.get('daily')).toMatchObject({ time: '18:45' });

  await turn('Log Your Food', false);
  expect(phone.planned.size).toBe(0);
  expect(readReminders(db)).toEqual({ daily: false, time: '18:45', checkIn: false });
});

it('refused: the switch goes back, with the way to Settings', async () => {
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  phone.answer = false;
  let answer = () => undefined as void;
  phone.thinking = new Promise((r) => (answer = r));
  await openApp('/reminders');
  await turn('Weekly Check-In', true);
  expect(isOn('Weekly Check-In')).toBe(true); // while the question is open
  await act(async () => answer());
  await wait(0);
  expect(isOn('Weekly Check-In')).toBe(false);
  expect(readReminders(db).checkIn).toBe(false);
  expect(screen.getByText(/^Notifications are off for MacroTracker/)).toBeTruthy();
  await press('Open Settings');
  expect(settings).toHaveBeenCalled();
});

it('taken away later: says so, until it’s allowed again', async () => {
  writePref(db, 'reminders', { daily: true, time: '20:00', checkIn: false });
  phone.permission = 'granted';
  await openApp('/reminders');
  expect(screen.queryByText('Open Settings')).toBeNull();
  const back = async () => {
    await act(async () => onState.forEach((fn) => fn('active')));
    await wait(0);
  };
  phone.permission = 'denied';
  await back();
  expect(screen.getByText('Open Settings')).toBeTruthy();
  expect(isOn('Log Your Food')).toBe(true);
  phone.permission = 'granted';
  await back();
  expect(screen.queryByText('Open Settings')).toBeNull();
});

it('on, but never asked on this phone: offers to ask', async () => {
  writePref(db, 'reminders', { daily: true, time: '20:00', checkIn: false });
  await openApp('/reminders');
  await press('Allow Notifications');
  await wait(0);
  expect(phone.asked).toBe(1);
  expect(screen.queryByText('Allow Notifications')).toBeNull();
});
