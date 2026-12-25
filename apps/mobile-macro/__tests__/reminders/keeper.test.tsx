import type * as NativeUi from '@macrotracker/native-ui';
import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { addDays, engine } from '@macrotracker/shared';
import { router } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import { AppState, type AppStateStatus } from 'react-native';
import type { MacroData } from '../../src/data/macro-data';
import type * as Provider from '../../src/data/provider';
import type * as DiaryDate from '../../src/log/diary-date';
import { deletePref, writePref } from '../../src/prefs/prefs';
import type { Planned } from '../../src/reminders/plan';
import { macroDomain } from '../../src/sync/domain';
import { localDate } from '../../src/time';
import { ACCOUNT, startSignedIn } from '../../test/app';
import { sheetCount } from '../../test/kit';
import { answerAlerts, press } from '../../test/log-kit';
import { HOME, OTHER, startNetwork } from '../../test/network';
import { dataOver, seedPlan } from '../../test/plan-rows';
import { phone } from '../../test/reminder-device';

/* The reminders in the whole app: what's planned when, and where a tap leads. Offline, so only the phone's own data counts. */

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
let mockData: MacroData | null;
let mockDay: DiaryDate.DiaryDate;
jest.mock('@macrotracker/native-ui', () => {
  const real = jest.requireActual<{ kit: typeof NativeUi }>('../../test/kit').kit;
  return {
    ...real,
    HeaderActions: function Buttons(p: Parameters<typeof real.HeaderActions>[0]) {
      mockData = jest.requireActual<typeof Provider>('../../src/data/provider').useMacroData();
      mockDay = jest.requireActual<typeof DiaryDate>('../../src/log/diary-date').useDiaryDate();
      return real.HeaderActions(p);
    },
  };
});

const today = localDate(new Date());
const dow = engine.weekdayOf(engine.toDay(today)) - 1;
let n: Awaited<ReturnType<typeof startNetwork>>;
let onState: ((s: AppStateStatus) => void)[] = [];

beforeEach(async () => {
  phone.reset();
  phone.permission = 'granted';
  n = await startNetwork();
  n.net.at.delete(HOME);
  deletePref(n.db, 'reminders');
  onState = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
    onState.push(fn);
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => jest.restoreAllMocks());

/** An account on this phone whose last check-in was so many days ago, with today as its check-in day. */
async function account(lastCheckIn: number, { synced = true, of = ACCOUNT } = {}) {
  const store = new SqliteStore(n.db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  const data = dataOver(n.db as SyncDb, store, { accountId: of });
  await data.write([
    { table: 'app_meta', op: 'upsert', row: { key: 'targets_update_dow', value: String(dow) } },
  ] as Parameters<typeof data.write>[0]);
  await seedPlan(data, { targets: addDays(today, -lastCheckIn), synced });
}
const on = (more = {}) =>
  writePref(n.db, 'reminders', { daily: true, time: '20:00', checkIn: true, ...more });
const left = (id: Planned['id']): Planned => ({
  id,
  title: 'before',
  body: '',
  opens: 'diary',
  time: '20:00',
  date: null,
});
const wait = (ms = 300) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async (url = '/') => {
  const app = await renderRouter('./app', { initialUrl: url });
  await wait();
  return app;
};
const tap = async (target: 'diary' | 'check-in') => {
  await act(async () => phone.tap(target));
  await wait();
};

describe('planning', () => {
  it('plans what’s on at the start, and again only when something changed', async () => {
    await account(0);
    on();
    await open();
    expect(phone.planned.get('daily')).toMatchObject({ time: '20:00' });
    expect(phone.planned.get('check-in')).toMatchObject({ date: addDays(today, 7), time: '09:00' });
    const times = phone.arranged.length;
    await act(async () => mockData!.changed(['log_entries', 'targets', 'prefs']));
    expect(phone.arranged).toHaveLength(times);
    await act(async () => {
      writePref(n.db, 'reminders', { daily: true, time: '07:30', checkIn: true });
      mockData!.changed(['prefs']);
    });
    expect(phone.planned.get('daily')).toMatchObject({ time: '07:30' });
  });

  it('looks again when the app comes back', async () => {
    on();
    phone.permission = 'denied';
    await open();
    expect(phone.planned.size).toBe(0);
    phone.permission = 'granted';
    await act(async () => onState.forEach((fn) => fn('active')));
    expect(phone.planned.has('daily')).toBe(true);
  });

  it('never clears what’s planned while the data is still opening', async () => {
    phone.planned.set('daily', left('daily'));
    await account(0);
    on();
    await open();
    expect(phone.arranged.length).toBeGreaterThan(0);
    expect(phone.arranged.every((a) => a.planned.some((p) => p.id === 'daily'))).toBe(true);
  });

  it('before the whole account is here, the check-in’s stays as it was', async () => {
    phone.planned.set('check-in', left('check-in'));
    await account(0, { synced: false });
    on();
    await open();
    expect(phone.planned.get('check-in')).toMatchObject({ title: 'before' });
  });

  it('signing out cancels all', async () => {
    answerAlerts('Sign Out'); // some of it isn't synced
    await account(0);
    on();
    await open('/account');
    expect(phone.planned.size).toBe(2);
    await press('Sign Out');
    await wait();
    expect(screen).toHavePathname('/sign-in');
    expect(phone.planned.size).toBe(0);
  });

  it('another account’s data on the phone: cancels all', async () => {
    phone.planned.set('daily', left('daily'));
    await account(0, { of: OTHER });
    on();
    await open();
    expect(phone.planned.size).toBe(0);
  });
});

describe('a tap', () => {
  it('opens the Diary on today, over whatever is open', async () => {
    await account(0);
    await open('/diary');
    await act(async () => mockDay.setDate('2026-11-30'));
    await act(async () => router.navigate('/settings'));
    await tap('diary');
    expect(screen).toHavePathname('/diary');
    expect(mockDay.isToday).toBe(true);
    expect(sheetCount()).toBe(1);
  });

  it.each(['/', '/diary-date', '/strategy', '/log-food'])('opens the Diary from %s', async (from) => {
    await account(0);
    await open(from);
    await tap('diary');
    expect(screen).toHavePathname('/diary');
    expect(sheetCount()).toBe(1);
  });

  it('that started the app opens the Diary, once', async () => {
    await account(0);
    phone.tap('diary');
    const app = await open();
    expect(screen).toHavePathname('/diary');
    expect(sheetCount()).toBe(1);
    await app.unmount();
    await open();
    expect(screen).toHavePathname('/');
  });

  it('that started the app opens the check-in that’s due, with the tabs under it', async () => {
    await account(7);
    phone.tap('check-in');
    await open();
    expect(screen).toHavePathname('/check-in');
    expect(sheetCount()).toBe(2);
    await tap('check-in');
    expect(sheetCount()).toBe(2);
    await act(async () => router.back());
    expect(screen).toHavePathname('/');
  });

  it.each(['/', '/partial-days', '/settings'])(
    'for a check-in that’s done since goes to Strategy from %s',
    async (from) => {
      await account(0);
      await open(from);
      await tap('check-in');
      expect(screen).toHavePathname('/strategy');
      expect(sheetCount()).toBe(1);
    },
  );

  it('signed out leads to sign-in and nothing more', async () => {
    startSignedIn(false);
    phone.tap('check-in');
    await open();
    expect(screen).toHavePathname('/sign-in');
    expect(phone.waiting).toBeNull();
  });
});
