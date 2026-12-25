import type * as NativeUi from '@macrotracker/native-ui';
import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import type { MacroData } from '../../src/data/macro-data';
import type * as Provider from '../../src/data/provider';
import { macroDomain } from '../../src/sync/domain';
import { localDate } from '../../src/time';
import type { WidgetSnapshot } from '../../src/widget/snapshot';
import { ACCOUNT, startSignedIn } from '../../test/app';
import { sheetCount } from '../../test/kit';
import { answerAlerts, press } from '../../test/log-kit';
import { HOME, OTHER, startNetwork } from '../../test/network';
import { dataOver, intakeRow, seedPlan, upsertAll } from '../../test/plan-rows';

/* The Home Screen's widget in the whole app: what it's given when, and where a tap leads. */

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
/** What the phone keeps for the widget: `left` from before the app started. */
const mockWidget = {
  kept: null as string | null,
  shows: 0,
  tapped: false,
  listener: null as (() => void) | null,
};
jest.mock('../../modules/widget', () => ({
  widget: {
    show: async (days: string | null) => {
      mockWidget.kept = days;
      mockWidget.shows++;
    },
    takeTap: () => {
      const was = mockWidget.tapped;
      mockWidget.tapped = false;
      return was;
    },
    addListener: (_: string, fn: () => void) => {
      mockWidget.listener = fn;
      return { remove: () => void (mockWidget.listener = null) };
    },
  },
}));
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

const today = localDate(new Date());
let n: Awaited<ReturnType<typeof startNetwork>>;
beforeEach(async () => {
  Object.assign(mockWidget, { kept: 'left', shows: 0, tapped: false, listener: null });
  n = await startNetwork();
  n.net.at.delete(HOME);
});

async function account({ synced = true, of = ACCOUNT } = {}) {
  const store = new SqliteStore(n.db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  await seedPlan(dataOver(n.db as SyncDb, store, { accountId: of }), { synced });
}
const wait = (ms = 300) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async (url = '/') => {
  await renderRouter('./app', { initialUrl: url });
  await wait();
};
const shown = () => (JSON.parse(mockWidget.kept!) as WidgetSnapshot).days[today]!;

it('gets the numbers at the start, and again only when they change', async () => {
  await account();
  await open();
  const { detail } = shown();
  const times = mockWidget.shows;
  await act(async () => mockData!.changed(['log_entries', 'targets', 'foods']));
  expect(mockWidget.shows).toBe(times);
  await act(async () => {
    await mockData!.write(upsertAll('log_entries', [intakeRow(today, 300, { id: 'more' })]));
  });
  await wait();
  expect(mockWidget.shows).toBe(times + 1);
  expect(shown().detail).not.toBe(detail);
});

it('signing out clears it', async () => {
  answerAlerts('Sign Out'); // some of it isn't synced
  await account();
  await open('/account');
  expect(shown().words).toMatch(/left|over/);
  await press('Sign Out');
  await wait();
  expect(screen).toHavePathname('/sign-in');
  expect(mockWidget.kept).toBeNull();
});

it('is cleared at a start signed out, such as when the app was killed while signing out', async () => {
  startSignedIn(false);
  await account();
  await open();
  expect(mockWidget.kept).toBeNull();
});

it('never shows another account’s data that’s still on the phone', async () => {
  await account({ of: OTHER });
  await open();
  expect(mockWidget.kept).toBeNull();
});

it('a reset clears it', async () => {
  await account();
  await open();
  expect(mockWidget.kept).not.toBeNull();
  const store = new SqliteStore(n.db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  await act(async () => {
    await store.reset();
    mockData!.changed(['log_entries', 'targets', 'user_profile']);
  });
  await wait();
  expect(mockWidget.kept).toBeNull();
});

it('keeps what it has while the data is still opening', async () => {
  await account();
  await renderRouter('./app', { initialUrl: '/' });
  expect(mockWidget.kept).not.toBeNull();
});

it.each(['/', '/log-food', '/settings'])('a tap opens the Diary from %s', async (from) => {
  await account();
  await open(from);
  mockWidget.tapped = true;
  await act(async () => mockWidget.listener!());
  await wait();
  expect(screen).toHavePathname('/diary');
  expect(sheetCount()).toBe(1);
});

it('a tap that started the app opens the Diary', async () => {
  await account();
  mockWidget.tapped = true;
  await open();
  expect(screen).toHavePathname('/diary');
});
