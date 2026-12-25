import type * as NativeUi from '@macrotracker/native-ui';
import type { TabSpec } from '@macrotracker/native-ui';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import type { Pressable as PressableType } from 'react-native';
import type { DiaryDate, LogParams } from '../../src/log/diary-date';
import type * as Routes from '../../src/navigation/routes';
import { type AmountOf, routes } from '../../src/navigation/routes';
import { startSignedIn } from '../../test/app';
import { doubleTap } from '../../test/kit';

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
let mockDay: DiaryDate;
jest.mock('@macrotracker/native-ui', () => {
  const real = jest.requireActual<typeof NativeUi>('@macrotracker/native-ui');
  const { Pressable } = jest.requireActual<{ Pressable: typeof PressableType }>('react-native');
  return {
    ...real,
    // The system's toolbar draws its own buttons, out of a test's reach.
    // Every tab has some, so this is also where the Diary's day is read.
    HeaderActions: function Buttons({ actions }: Parameters<typeof real.HeaderActions>[0]) {
      mockDay = jest
        .requireActual<{ useDiaryDate: () => DiaryDate }>('../../src/log/diary-date')
        .useDiaryDate();
      return actions.map((a) => <Pressable key={a.label} accessibilityLabel={a.label} onPress={a.onPress} />);
    },
    AppTabs: (p: Parameters<typeof real.AppTabs>[0]) => {
      mockTabs = p.tabs;
      return real.AppTabs(p);
    },
  };
});

let mockLog: LogParams;
let mockAmount: AmountOf | null;
let mockId: string | null;
let mockMode: Routes.FlowMode;
const mockRead: {
  metric?: string;
  day?: string | null;
  photo?: string;
  edit?: ReturnType<typeof Routes.usePhotoEdit>;
  compare?: ReturnType<typeof Routes.useCompared>;
} = {};
jest.mock('../../src/navigation/routes', () => {
  const real = jest.requireActual<typeof Routes>('../../src/navigation/routes');
  return {
    ...real,
    useFlowMode: () => (mockMode = real.useFlowMode()),
    useMetricKey: () => (mockRead.metric = real.useMetricKey()),
    useMeasuredDay: () => (mockRead.day = real.useMeasuredDay()),
    usePhotoId: () => (mockRead.photo = real.usePhotoId()),
    usePhotoEdit: () => (mockRead.edit = real.usePhotoEdit()),
    useCompared: () => (mockRead.compare = real.useCompared()),
    useEditedId: () => (mockId = real.useEditedId()),
    // Log Food reads the day it logs to; Amount, what it's for.
    useLogParams: () => (mockLog = real.useLogParams()),
    useAmountOf: () => {
      mockLog = real.useLogParams();
      return (mockAmount = real.useAmountOf());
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
  '/log-weight',
  '/measurements',
  '/metric/waist',
  '/photos',
  '/photos/p1',
  '/compare',
  '/insights',
  '/measure',
  '/photo',
  '/past-goals',
  '/partial-days',
  '/check-in',
  '/goal',
  '/program',
  '/setup',
  '/profile',
  '/log-food',
  '/amount',
  '/quick-add',
  '/barcode',
  '/library',
  '/library/00000000-0000-4000-8000-0000000000b1',
  '/library/share',
  '/foods/new/edit',
  '/recipes/r1/edit',
  '/settings',
  '/account',
  '/server',
  '/change-server',
  '/diary-hours',
  '/food-regions',
  '/measurements-shown',
  '/photo-poses',
  '/about',
  '/move-from-old-app',
  '/import-history',
  '/backups',
  '/reminders',
  '/health',
])('%s opens', async (url) => {
  await open(url);
  expect(screen).toHavePathname(url);
  expect(screen.queryByText('Unmatched Route')).toBeNull();
});

it.each([
  '/settings',
  '/log-food',
  '/amount',
  '/foods/new/edit',
  '/log-weight',
  '/measure',
  '/photo',
  '/check-in',
  '/goal?mode=edit',
  '/program?mode=new',
  '/setup',
])('a link to %s has the tabs under it', async (url) => {
  await open(url);
  expect(router.canGoBack()).toBe(true);
  await act(async () => router.back());
  expect(screen).toHavePathname('/');
});

it.each(['/diary-hours', '/profile', '/import-history', '/backups', '/reminders', '/health'])(
  'a link to %s has Settings under it',
  async (url) => {
    await open(url);
    await act(async () => router.back());
    expect(screen).toHavePathname('/settings');
  },
);

it.each(['/past-goals', '/partial-days'])('a link to %s has Strategy under it', async (url) => {
  await open(url);
  await act(async () => router.back());
  expect(screen).toHavePathname('/strategy');
});

it.each(['/measurements', '/metric/waist', '/photos', '/photos/p1', '/compare'])(
  'a link to %s has Body under it',
  async (url) => {
    await open(url);
    await act(async () => router.back());
    expect(screen).toHavePathname('/body');
  },
);

it('a link to Insights has the Dashboard under it', async () => {
  await open('/insights');
  await act(async () => router.back());
  expect(screen).toHavePathname('/');
});

it.each(['/library/share', '/library/00000000-0000-4000-8000-0000000000b1'])(
  'a link to %s has the Shared Library under it',
  async (url) => {
    await open(url);
    await act(async () => router.back());
    expect(screen).toHavePathname('/library');
  },
);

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

it.each(['/', '/diary', '/strategy', '/body'])(
  'a double tap on Settings from %s opens it once',
  async (url) => {
    await open(url);
    const buttons = screen.getAllByLabelText('Settings');
    await act(async () => doubleTap(buttons[['/', '/diary', '/strategy', '/body'].indexOf(url)]!));
    expect(screen).toHavePathname('/settings');
    await act(async () => router.back());
    expect(screen).toHavePathname(url);
  },
);

it.each([
  ['/settings', /^me@example.com/, '/account'],
  ['/settings', /^Server/, '/server'],
  ['/settings', 'Move From the Old App', '/move-from-old-app'],
  ['/settings', 'Import History', '/import-history'],
  ['/settings', 'Backups', '/backups'],
  ['/settings', 'Reminders', '/reminders'],
  ['/settings', /^Apple Health/, '/health'],
  ['/settings', 'About and Licenses', '/about'],
  ['/settings', /^Diary Hours/, '/diary-hours'],
  ['/settings', /^Food Regions/, '/food-regions'],
  ['/settings', 'Measurements Shown', '/measurements-shown'],
  ['/settings', /^Photo Poses/, '/photo-poses'],
  ['/server', 'Change Server', '/change-server'],
])('from %s a double tap on %s opens %s once', async (from, row, to) => {
  await open(from);
  await act(async () => doubleTap(screen.getByLabelText(row)));
  expect(screen).toHavePathname(to);
  await act(async () => router.back());
  expect(screen).toHavePathname(from);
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

  it('say whether a goal or program is new or being edited', async () => {
    await open('/strategy');
    for (const mode of ['new', 'edit'] as const) {
      await act(async () => router.push(routes.goal(mode)));
      expect(screen).toHavePathname('/goal');
      expect(mockMode).toBe(mode);
      await act(async () => router.back());
      await act(async () => router.push(routes.program(mode)));
      expect(screen).toHavePathname('/program');
      expect(mockMode).toBe(mode);
      await act(async () => router.back());
    }
    // A link that doesn't say.
    await act(async () => router.push('/goal'));
    expect(mockMode).toBe('new');
  });

  it('say which metric, day or photo, and what Compare starts with', async () => {
    await open('/body');
    const go = async (to: Parameters<typeof router.push>[0]) => {
      await act(async () => router.push(to));
      const read = { ...mockRead };
      await act(async () => router.back());
      return read;
    };
    expect((await go(routes.metric('waist_to_hip'))).metric).toBe('waist_to_hip');
    expect((await go(routes.measure('2026-11-30'))).day).toBe('2026-11-30');
    expect((await go(routes.measure())).day).toBeNull();
    expect((await go(routes.photo('p1'))).photo).toBe('p1');
    const picked = { uri: 'file:///a b/50%&1.jpg', width: 3, height: 4 };
    expect((await go(routes.newPhoto(picked))).edit).toEqual({ picked, id: null });
    expect((await go(routes.editPhoto('p1'))).edit).toEqual({ picked: null, id: 'p1' });
    expect((await go('/photo?uri=x&width=no')).edit).toEqual({ picked: null, id: null });
    expect((await go(routes.compare('a', 'b'))).compare).toEqual({ before: 'a', after: 'b' });
    expect((await go(routes.compare())).compare).toEqual({});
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
    await fireEvent.press(screen.getByTestId('settings-account'));
    await press('Sign Out');
    await act(async () => void (await jest.advanceTimersByTimeAsync(100)));
    expect(screen).toHavePathname('/sign-in');
  });
});
