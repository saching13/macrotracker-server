import type * as NativeUi from '@macrotracker/native-ui';
import type { TabSpec } from '@macrotracker/native-ui';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import type { ReactNode } from 'react';
import type { Pressable as PressableType, Text as TextType } from 'react-native';
import type { DiaryDate, LogParams } from '../../src/log/diary-date';
import type * as Routes from '../../src/navigation/routes';
import { type AmountOf, routes } from '../../src/navigation/routes';
import { startSignedIn } from '../../test/app';

/*
 * The real `app` directory with its real providers, over a database in
 * memory and no server: every address opens a screen, a linked one has a way
 * back to the tabs, and the search button logs to the right day.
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

let mockTabs: readonly TabSpec[] = [];
jest.mock('@macrotracker/native-ui', () => {
  const real = jest.requireActual<typeof NativeUi>('@macrotracker/native-ui');
  const { Pressable } = jest.requireActual<{ Pressable: typeof PressableType }>('react-native');
  return {
    ...real,
    // The system's toolbar draws its own buttons, out of a test's reach.
    HeaderActions: ({ actions }: Parameters<typeof real.HeaderActions>[0]) =>
      actions.map((a) => <Pressable key={a.label} accessibilityLabel={a.label} onPress={a.onPress} />),
    AppTabs: (p: Parameters<typeof real.AppTabs>[0]) => {
      mockTabs = p.tabs;
      return real.AppTabs(p);
    },
  };
});

let mockDay: DiaryDate;
let mockLog: LogParams;
let mockAmount: AmountOf | null;
let mockId: string | null;
jest.mock('../../src/ui/placeholder', () => {
  const { Text } = jest.requireActual<{ Text: typeof TextType }>('react-native');
  const { useDiaryDate } = jest.requireActual<{ useDiaryDate: () => DiaryDate }>('../../src/log/diary-date');
  return {
    Placeholder: ({ children }: { children?: ReactNode }) => {
      mockDay = useDiaryDate();
      // What the next screens will read from their addresses.
      const params = jest.requireActual<typeof Routes>('../../src/navigation/routes');
      mockLog = params.useLogParams();
      mockAmount = params.useAmountOf();
      mockId = params.useEditedId();
      return <Text>{children ?? 'placeholder'}</Text>;
    },
  };
});

beforeEach(() => {
  global.fetch = jest.fn(() => Promise.reject(new TypeError('offline')));
  startSignedIn(true);
});

/** The app at this address, once it has read the session and the database. (renderRouter's timers are fake.) */
const open = async (url: string) => {
  const app = await renderRouter('./app', { initialUrl: url });
  await act(async () => void (await jest.advanceTimersByTimeAsync(100)));
  return app;
};
const press = async (label: string) => {
  await fireEvent.press(screen.getByLabelText(label));
};
const logButton = () => mockTabs.find((t) => t.name === 'log')!;

it.each([
  '/',
  '/diary',
  '/strategy',
  '/body',
  '/log-food',
  '/amount',
  '/quick-add',
  '/barcode',
  '/library',
  '/foods/new/edit',
  '/recipes/r1/edit',
  '/settings',
  '/server',
  '/change-server',
  '/diary-hours',
  '/move-from-old-app',
])('%s opens', async (url) => {
  await open(url);
  expect(screen).toHavePathname(url);
  expect(screen.queryByText('Unmatched Route')).toBeNull();
});

it('Strategy and Body say where they are for now', async () => {
  await open('/strategy');
  expect(screen.getAllByText(/in the current app for now/)).toHaveLength(2);
});

it.each(['/settings', '/log-food', '/amount', '/foods/new/edit'])(
  'a link to %s has the tabs under it',
  async (url) => {
    await open(url);
    expect(router.canGoBack()).toBe(true);
    await act(async () => router.back());
    expect(screen).toHavePathname('/');
  },
);

it('a link into Settings has Settings under it', async () => {
  await open('/diary-hours');
  await act(async () => router.back());
  expect(screen).toHavePathname('/settings');
});

it('a link to the search button’s own route goes to the Diary', async () => {
  await open('/log');
  expect(screen).toHavePathname('/diary');
});

it('the person button is on all four tabs, and opens Settings', async () => {
  await open('/diary');
  const buttons = screen.getAllByLabelText('Settings'); // every tab is drawn from the start
  expect(buttons).toHaveLength(4);
  await fireEvent.press(buttons[1]!);
  expect(screen).toHavePathname('/settings');
  expect(screen.getByLabelText(/me@example.com/)).toBeTruthy();
  await press('Close');
  expect(screen).toHavePathname('/diary');
});

describe('the search button', () => {
  it('opens Log Food over the tab it was tapped on, once, and closing returns there', async () => {
    await open('/body');
    expect(mockTabs.map((t) => t.title)).toEqual(['Dashboard', 'Diary', 'Strategy', 'Body', 'Log Food']);
    await act(async () => {
      logButton().onPress!();
      logButton().onPress!();
    });
    expect(screen).toHavePathname('/log-food');
    expect(mockLog).toEqual({});
    await act(async () => router.back());
    expect(screen).toHavePathname('/body');
  });

  it('logs to the day the Diary shows, and to today from any other tab', async () => {
    await open('/diary');
    const tabs = mockTabs;
    await act(async () => mockDay.setDate('2026-11-30'));
    await act(async () => logButton().onPress!());
    expect(mockLog).toEqual({ date: '2026-11-30' });
    // Closing Log Food finds the Diary on the same day.
    await act(async () => router.back());
    expect(mockDay.date).toBe('2026-11-30');
    // Another tab: today, and so is the Diary when coming back to it.
    await act(async () => router.navigate('/strategy'));
    await act(async () => logButton().onPress!());
    expect(mockLog).toEqual({});
    await act(async () => router.back());
    await act(async () => router.navigate('/diary'));
    expect(mockDay.isToday).toBe(true);
    expect(mockTabs).toBe(tabs); // the tab bar wasn't redrawn for any of it
  });
});

describe('addresses with params', () => {
  it('say what Amount is for, and the day it logs to', async () => {
    await open('/diary');
    const log = { date: '2026-11-30', time: '08:00' };
    const product = {
      name: 'Bar & “Co” 50%',
      serving_qty: 100,
      serving_unit: 'g',
      kcal_per_serving: 400,
      protein_g: 1,
      carb_g: 2,
      fat_g: 3,
    };
    const all: AmountOf[] = [
      { food: 'f1' },
      { food: 'f1', serving: 'cup', amount: 1.5 },
      { recipe: 'r1', amount: 2 },
      { product },
      { picked: 'picked-3' },
      { entry: 'e1' },
    ];
    for (const of of all) {
      await act(async () => router.push(routes.amount(of, log)));
      expect(mockAmount).toEqual(of);
      expect(mockLog).toEqual(log);
      await act(async () => router.back());
    }
  });

  it('tell a new food from one being edited', async () => {
    await open('/diary');
    await act(async () => router.push(routes.newFood({ barcode: '0123' })));
    expect(screen).toHavePathname('/foods/new/edit');
    expect(mockId).toBeNull();
    await act(async () => router.push(routes.editRecipe('r1')));
    expect(screen).toHavePathname('/recipes/r1/edit');
    expect(mockId).toBe('r1');
  });
});

describe('signing in and out', () => {
  it('signed out, every address is the sign-in form', async () => {
    startSignedIn(false);
    await open('/diary');
    expect(screen).toHavePathname('/sign-in');
    expect(screen.getByRole('header', { name: 'MacroTracker' })).toBeTruthy();
  });

  it('Sign Out goes back to the form', async () => {
    await open('/settings');
    await press('Sign Out');
    await act(async () => void (await jest.advanceTimersByTimeAsync(100)));
    expect(screen).toHavePathname('/sign-in');
  });
});
