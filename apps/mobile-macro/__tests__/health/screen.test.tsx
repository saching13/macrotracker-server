import { act, fireEvent, screen } from 'expo-router/testing-library';
import { Linking } from 'react-native';
import { health_records, log_entries, weight_entries } from '../../src/db/schema';
import { deletePref, type HealthChoices, readPref, writePref } from '../../src/prefs/prefs';
import { ACCOUNT } from '../../test/app';
import { failure, phoneHealth } from '../../test/health-device';
import { answerAlerts, button, doublePress, openApp, press, wait } from '../../test/log-kit';
import { HOME, startNetwork } from '../../test/network';
import { sampleRow } from '../../test/rows';

/* Settings › Apple Health in the whole app, with a server that answers. It's Sunday, December 20, 2026, 6 PM. */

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

let n: Awaited<ReturnType<typeof startNetwork>>;
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 20, 18) });
  n = await startNetwork();
  phoneHealth.reset();
  n.db.delete(health_records).run();
  for (const key of ['health', 'health_done', 'health_ignored_imports'] as const) deletePref(n.db, key);
});
afterEach(() => jest.restoreAllMocks());

const choices = () => readPref(n.db, 'health')?.[ACCOUNT];
const on = (more: Partial<HealthChoices> = {}) =>
  writePref(n.db, 'health', {
    [ACCOUNT]: {
      on: true,
      since: '2026-12-10T00:00:00.000Z',
      again: null,
      readWeight: true,
      writeWeight: true,
      writeMeals: true,
      ...more,
    },
  });
const onServer = (table: 'log_entries' | 'weight_entries', row: Record<string, unknown>) =>
  n.mine.bootstrap({ schema_version: 11, rows: [{ table, row: sampleRow(table, row) }] } as never);
const entry = (id: string, more = {}) =>
  onServer('log_entries', {
    id,
    food_id: null,
    recipe_id: null,
    created_at: '2026-12-19T08:00:00.000Z',
    local_date: '2026-12-19',
    logged_time: '08:00',
    ...more,
  });
const toggle = async (name: string, value: boolean) => {
  await fireEvent(screen.getByRole('switch', { name: new RegExp(`^${name}`) }), 'valueChange', value);
  await wait(6000);
};

it('asks about the old app and then the system, reads weigh-ins, and sends nothing from before', async () => {
  entry('before');
  phoneHealth.weights = [{ id: 'W1', at: '2026-12-18T07:00:00.000Z', kg: 81.2, source: 'com.scale' }];
  const alerts = answerAlerts('It’s Off');
  await openApp('/health');
  await wait(2000);
  expect(screen.queryByText('Sync Now')).toBeNull();
  await toggle('Apple Health', true);
  expect(alerts).toEqual(['Is Apple Health Off in the Old App?']);
  expect(phoneHealth.asked).toEqual([expect.objectContaining({ readWeight: true, writeMeals: true })]);
  expect(choices()).toMatchObject({ on: true, again: null });
  expect(n.db.select().from(weight_entries).all()).toMatchObject([{ health_uuid: 'W1', weight_kg: 81.2 }]);
  expect(phoneHealth.calls).toEqual([]);
  expect(screen.getByTestId('health-last')).toBeTruthy();
  expect(readPref(n.db, 'health_done')?.[ACCOUNT]?.at).toBeTruthy();
});

it('Cancel leaves it off and asks the system nothing', async () => {
  answerAlerts('Cancel');
  await openApp('/health');
  await wait(2000);
  await toggle('Apple Health', true);
  expect(phoneHealth.asked).toEqual([]);
  expect(choices()?.on ?? false).toBe(false);
});

it('an entry from another device goes there by itself, 3 seconds after the account is synced', async () => {
  on();
  entry('web');
  await openApp('/');
  await wait(2000);
  expect(phoneHealth.meals()).toHaveLength(0);
  await wait(4000);
  expect(phoneHealth.meals()).toMatchObject([{ key: `${ACCOUNT}/web` }]);
});

it('offline, Health isn’t touched, and Sync Now says why', async () => {
  on();
  entry('web');
  n.net.at.delete(HOME);
  await openApp('/health');
  await wait(10_000);
  await press('Sync Now');
  await wait(6000);
  expect(screen.getByText(/^Your server can’t be reached/)).toBeTruthy();
  expect(phoneHealth.calls).toEqual([]);
  expect(phoneHealth.read).toEqual([]);
});

it('Sync Now runs once from a double tap', async () => {
  on();
  await openApp('/health');
  await wait(8000);
  phoneHealth.read = [];
  await doublePress('Sync Now');
  await wait(1000);
  expect(phoneHealth.read).toHaveLength(1);
  await wait(6000);
});

it('says what isn’t allowed, what failed, and that no weigh-in has come', async () => {
  on();
  entry('a');
  phoneHealth.denied.add('meal');
  await openApp('/health');
  await wait(8000);
  expect(screen.getByText(/^Apple Health doesn’t let this app save your meals\./)).toBeTruthy();
  phoneHealth.denied.clear();
  phoneHealth.step = () => {
    throw failure();
  };
  await press('Sync Now');
  await wait(6000);
  expect(screen.getByText(/^1 meal couldn’t be changed/)).toBeTruthy();
  phoneHealth.step = null;
  await press('Sync Now');
  await wait(6000);
  expect(screen.queryByText(/couldn’t be changed/)).toBeNull();
  expect(screen.getByText(/iOS doesn’t say whether this app may read them/)).toBeTruthy();
});

it('a switch turned on asks the system; turned off, what’s there stays', async () => {
  on({ writeMeals: false });
  entry('a');
  await openApp('/health');
  await wait(8000);
  await toggle('Send Food', true);
  expect(phoneHealth.asked).toEqual([expect.objectContaining({ writeMeals: true })]);
  expect(phoneHealth.meals()).toHaveLength(1);
  await toggle('Send Food', false);
  expect(phoneHealth.meals()).toHaveLength(1);
});

it('the old app’s records: Send Again, once they’re said to be deleted', async () => {
  on();
  entry('old', { health_uuid: 'mt:x', created_at: '2026-12-01T08:00:00.000Z' });
  const alerts = answerAlerts('Send Again');
  await openApp('/health');
  await wait(8000);
  expect(phoneHealth.meals()).toHaveLength(0);
  await press('Send Again');
  await wait(6000);
  expect(alerts).toEqual(['Did You Delete the Old App’s Records?']);
  expect(phoneHealth.meals()).toHaveLength(1);
  expect(screen.queryByText('Send Again')).toBeNull();
  expect(n.db.select().from(log_entries).all()).toMatchObject([{ health_uuid: 'mt:x' }]);
});

it('editing an entry the old app sent says that Health keeps the old numbers', async () => {
  on();
  entry('old', { health_uuid: 'mt:x' });
  entry('new');
  await openApp('/quick-add?entry=old');
  await wait(3000);
  const note = 'Apple Health keeps the old numbers. Only the old app can change them.';
  expect(screen.queryByText(note)).toBeNull();
  await fireEvent.changeText(screen.getAllByLabelText(/^Protein/).at(-1)!, '99');
  await wait(100);
  expect(screen.getByText(note)).toBeTruthy();
});

it('Import History says nothing goes to Health, only while it’s on', async () => {
  await openApp('/import-history');
  await wait(1000);
  expect(screen.queryByText(/goes to Apple Health/)).toBeNull();
  await act(async () => screen.unmount() as unknown as Promise<void>);
  on();
  await openApp('/import-history');
  await wait(1000);
  expect(screen.getByText(/None of it goes to Apple Health\.$/)).toBeTruthy();
});

it('in a build without it: says so in Settings, and links to how', async () => {
  phoneHealth.state = 'none';
  on();
  const link = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await openApp('/settings');
  await wait(8000);
  expect(screen.getByText('Needs installing from a Mac')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(/^Apple Health/));
  await wait(100);
  await fireEvent.press(button('How to Install It'));
  expect(link).toHaveBeenCalledWith(expect.stringContaining('docs/mobile-install.md'));
  expect(phoneHealth.calls).toEqual([]);
  expect(phoneHealth.asked).toEqual([]);
});
