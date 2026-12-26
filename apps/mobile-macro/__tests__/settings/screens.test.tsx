import type * as NativeUi from '@macrotracker/native-ui';
import { FOOD_REGIONS_KEY } from '@macrotracker/shared';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import type { Pressable as PressableType } from 'react-native';
import { Alert, Linking } from 'react-native';
import { app_meta, foods, sync_outbox, sync_state, user_profile } from '../../src/db/schema';
import { ACCOUNT, secureStore } from '../../test/app';
import { AWAY, HOME, ME, OTHER, PASSWORD, YOU, addAccount, startNetwork } from '../../test/network';
import { sampleRow } from '../../test/rows';

/* Settings and signing in, in the whole app: its real session, sync and database, and servers that answer. */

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
jest.mock('@macrotracker/native-ui', () => {
  const real = jest.requireActual<typeof NativeUi>('@macrotracker/native-ui');
  const { Pressable } = jest.requireActual<{ Pressable: typeof PressableType }>('react-native');
  return {
    ...real,
    // The system's toolbar draws its own buttons, out of a test's reach.
    HeaderActions: ({ actions }: Parameters<typeof real.HeaderActions>[0]) =>
      actions.map((a) => <Pressable key={a.label} accessibilityLabel={a.label} onPress={a.onPress} />),
  };
});

let n: Awaited<ReturnType<typeof startNetwork>>;
/** What the system's question is answered with; null leaves it open. */
let answer: 'cancel' | 'action' | null;
let alert: jest.SpyInstance;
beforeEach(async () => {
  n = await startNetwork();
  answer = 'action';
  alert = jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_t, _m, b) =>
      answer === null
        ? undefined
        : b?.find((x) => (x.style === 'cancel') === (answer === 'cancel'))?.onPress?.(),
    );
});
afterEach(() => jest.restoreAllMocks());

const wait = (ms = 100) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async (url: string) => {
  await renderRouter('./app', { initialUrl: url });
  await wait();
};
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await wait();
};
const pressRow = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await wait();
};
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const seed = (data: typeof n.mine, ...rows: [Parameters<typeof sampleRow>[0], object][]) =>
  data.bootstrap({
    schema_version: 11,
    rows: rows.map(([table, over]) => ({ table, row: sampleRow(table, { ...over }) })),
  });
const foodNames = () =>
  n.db
    .select({ name: foods.name })
    .from(foods)
    .all()
    .map((f) => f.name);
const outbox = () => n.db.select().from(sync_outbox).all();
const session = async () =>
  JSON.parse((await secureStore.getItemAsync('mtmacro.session')) ?? 'null') as unknown;
/** Something changed on the phone while its server doesn't answer. */
const changeOffline = async (food: string) => {
  n.net.at.delete(HOME);
  n.db
    .insert(foods)
    .values(sampleRow('foods', { name: food }) as never)
    .run();
  const [row] = n.db
    .select()
    .from(foods)
    .all()
    .filter((f) => f.name === food);
  n.db
    .insert(sync_outbox)
    .values({
      change_id: `00000000-0000-4000-9000-${String(outbox().length).padStart(12, '0')}`,
      tbl: 'foods',
      row_id: row!.id,
      op: 'insert',
      changed_at: new Date().toISOString(),
      row,
      base_rev: null,
    } as never)
    .run();
};

describe('Settings', () => {
  it('shows only what works, and says when it synced', async () => {
    seed(n.mine, ['user_profile', {}]);
    await open('/settings');
    expect(screen.getByRole('button', { name: `${ME}, Synced just now` })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Server: 100.64.0.7:8080' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Diary Hours: 7 AM – 10 PM' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Apple Health: Off' })).toBeTruthy();
    const data = ['Move From the Old App', 'Import History', 'Backups', 'About and Licenses'];
    const names = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string);
    expect(names.slice(-4)).toEqual(data);
    expect(names).toContain('Reminders');
    await pressRow('About and Licenses');
    expect(screen).toHavePathname('/about');
  });

  it('changes the units in the synced profile', async () => {
    seed(n.mine, ['user_profile', { height_cm: 171 }]);
    await open('/settings');
    expect(screen.getByLabelText('Energy: kcal')).toBeTruthy();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'kJ' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'lb, ft' }));
    await wait();
    expect(screen.getByLabelText('Energy: kJ')).toBeTruthy();
    expect(n.db.select().from(user_profile).get()).toMatchObject({
      unit_energy: 'kj',
      unit_mass: 'lb',
      height_cm: 171,
    });
    await wait(3000);
    expect(n.mine.snapshot()['user_profile/me']).toMatchObject({ unit_energy: 'kj', unit_mass: 'lb' });
  });

  it('has no Units before there’s a profile to keep them in', async () => {
    await open('/settings');
    expect(screen.queryByLabelText(/^Energy/)).toBeNull();
    expect(screen.getByRole('button', { name: /^Food Regions/ })).toBeTruthy();
  });

  it('offline, says how much waits', async () => {
    await changeOffline('Dal');
    await open('/settings');
    expect(screen.getByRole('button', { name: `${ME}, Offline · 1 change not synced` })).toBeTruthy();
  });

  it('with another account’s unsynced diary here, says so and offers the way out', async () => {
    seed(n.mine, ['foods', { name: 'Mine' }]);
    await changeOffline('Theirs');
    n.net.at.set(HOME, n.home);
    n.db
      .insert(sync_state)
      .values({ id: 1, account_id: OTHER, cursor: 0, bootstrapped: true } as never)
      .run();
    await open('/settings');
    expect(screen.getByText('This phone still has another account’s diary.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Food Regions/ })).toBeNull();
    await pressRow('Reset This Phone’s Sync Data');
    expect(foodNames()).toEqual(['Mine']);
    expect(screen.getByRole('button', { name: /^Food Regions/ })).toBeTruthy();
  });
});

describe('Food Regions', () => {
  const saved = () => n.db.select().from(app_meta).get()?.value;
  const row = (name: string) => screen.getByRole('button', { name });

  it('starts at the phone’s country, takes three, and Worldwide clears them', async () => {
    await open('/food-regions');
    expect(row('United States').props.accessibilityState).toMatchObject({ selected: true });
    await pressRow('India');
    await pressRow('Canada');
    expect(saved()).toBe('us,in,ca');
    expect(row('Japan').props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByText(/3 countries is the most/)).toBeTruthy();
    await pressRow('United States');
    expect(saved()).toBe('in,ca');
    await pressRow('Worldwide');
    expect(saved()).toBe('world');
    expect(row('Worldwide').props.accessibilityState).toMatchObject({ selected: true });
    await wait(3000);
    expect(n.mine.snapshot()[`app_meta/${FOOD_REGIONS_KEY}`]).toEqual({
      key: FOOD_REGIONS_KEY,
      value: 'world',
    });
  });

  it('removing the last one is worldwide', async () => {
    seed(n.mine, ['app_meta', { key: FOOD_REGIONS_KEY, value: 'fr' }]);
    await open('/food-regions');
    await pressRow('France');
    expect(saved()).toBe('world');
  });
});

describe('Server', () => {
  it('is connected, syncs now, and shows what waits', async () => {
    await open('/server');
    expect(screen.getByLabelText(`Address: ${HOME}`)).toBeTruthy();
    expect(screen.getByLabelText('Status: Connected')).toBeTruthy();
    expect(screen.getByLabelText('Last Sync: Just now')).toBeTruthy();
    expect(screen.getByLabelText('Not Synced: None')).toBeTruthy();
    expect(screen.queryByText('Refused by the Server')).toBeNull();
    const before = n.mine.calls.status;
    await press('server-sync');
    expect(n.mine.calls.status).toBe(before + 1);
    await wait(120_000);
    expect(screen.getByLabelText('Last Sync: 2 minutes ago')).toBeTruthy();
  });

  it('no answer: says so and counts the changes kept', async () => {
    await changeOffline('Dal');
    await open('/server');
    expect(screen.getByLabelText('Status: No connection')).toBeTruthy();
    expect(screen.getByLabelText('Not Synced: 1 change')).toBeTruthy();
    expect(screen.getByText(/kept on this phone until the server answers/)).toBeTruthy();
  });

  it('shows what the server refused', async () => {
    n.mine.extraRules = [(t) => (t === 'foods' ? 'not that' : null)];
    await changeOffline('Dal');
    n.net.at.set(HOME, n.home);
    await open('/server');
    expect(screen.getByLabelText('Refused by the Server: 1 change')).toBeTruthy();
    expect(foodNames()).toEqual([]);
  });
});

describe('Change Server', () => {
  const signIn = async (server: string, email: string, password = PASSWORD) => {
    await type('Server', server);
    await type('Email', email);
    await type('Password', password);
    await press('sign-in-submit');
  };
  const start = async (offline?: string) => {
    seed(n.mine, ['foods', { name: 'Mine' }]);
    seed(n.yours, ['foods', { name: 'Yours' }]);
    await open('/server');
    expect(foodNames()).toEqual(['Mine']);
    if (offline) await changeOffline(offline);
    await press('server-change');
  };
  const expectUnchanged = async (names: string[]) => {
    expect(await session()).toMatchObject({ accessToken: 'a', userId: ACCOUNT });
    expect(await secureStore.getItemAsync('mtmacro.server_url')).toBe(HOME);
    expect(foodNames().sort()).toEqual(names);
    expect(n.home.live()).toEqual(['Bearer a']);
  };

  it('the same server at a new address keeps everything without asking, and sends what waited', async () => {
    await start('Offline');
    n.net.at.set('http://new.lan', n.home);
    expect(screen.getByLabelText('Email').props.value).toBe(ME);
    await signIn('new.lan', ME);
    expect(alert).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/server');
    expect(screen.getByLabelText('Address: http://new.lan')).toBeTruthy();
    expect(foodNames().sort()).toEqual(['Mine', 'Offline']);
    await wait(3000);
    expect(outbox()).toEqual([]);
    expect(Object.values(n.mine.snapshot()).map((r) => r.name)).toContain('Offline');
    expect(n.home.live()).toHaveLength(1);
  });

  it('another account asks first, with the count; Cancel leaves everything', async () => {
    await start('Offline');
    answer = 'cancel';
    await signIn(AWAY, YOU);
    expect(alert.mock.calls[0]![0]).toBe('Replace What’s on This Phone?');
    expect(alert.mock.calls[0]![1]).toMatch(/1 change on this phone hasn’t synced and will be lost\.$/);
    expect(screen).toHavePathname('/change-server');
    await expectUnchanged(['Mine', 'Offline']);
    expect(outbox()).toHaveLength(1);
    expect(n.away.live()).toEqual([]);
  });

  it('agreeing replaces the phone’s data and signs the old session out', async () => {
    await start();
    await signIn(AWAY, YOU);
    expect(alert.mock.calls[0]![1]).toMatch(/Everything on this phone has synced\.$/);
    expect(await session()).toMatchObject({ userId: OTHER, email: YOU, serverUrl: AWAY });
    expect(foodNames()).toEqual(['Yours']);
    expect(screen.getByLabelText(`Address: ${AWAY}`)).toBeTruthy();
    expect(n.home.live()).toEqual([]);
    expect(Object.values(n.yours.snapshot()).map((r) => r.name)).toEqual(['Yours']);
  });

  it('leaving while it signs in gives the new session up', async () => {
    await start();
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    n.net.before = (r) => (r.path === '/v1/auth/login' ? held : undefined);
    await signIn(AWAY, YOU);
    await act(async () => router.back());
    go();
    await wait();
    expect(alert).not.toHaveBeenCalled();
    await expectUnchanged(['Mine']);
    expect(n.away.sessions.size).toBe(1);
    expect(n.away.live()).toEqual([]);
  });

  it('what goes wrong is said, and changes nothing', async () => {
    await start();
    await signIn(AWAY, YOU, 'wrong');
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong email or password.');
    await signIn('http://nowhere:1', YOU);
    expect(screen.getByRole('alert')).toHaveTextContent(/^No answer from nowhere:1/);
    n.yours.schema = { min: 12, max: 12 };
    await signIn(AWAY, YOU);
    expect(screen.getByRole('alert')).toHaveTextContent('Update the app to sync with this server');
    await expectUnchanged(['Mine']);
    expect(n.away.live()).toEqual([]);
  });

  it('takes an invitation, but not a reset link', async () => {
    await start();
    await type('Server', `${AWAY}/reset-password#type=recovery&token_hash=0123456789`);
    expect(screen.getByRole('alert')).toHaveTextContent(/resets a password/);
    await type('Server', `${AWAY}/accept-invite#type=invite&token_hash=0123456789`);
    expect(screen.getByText(/You’re invited/)).toBeTruthy();
  });
});

describe('signing in', () => {
  const start = async (url = '/sign-in') => {
    n = await startNetwork(false);
    await open(url);
  };

  it('server first, over plain HTTP, and into the app', async () => {
    await start();
    await type('Server', '100.64.0.7:8080');
    await type('Email', ME);
    await type('Password', PASSWORD);
    await press('sign-in-submit');
    expect(screen).toHavePathname('/setup'); // a new account
    expect(await secureStore.getItemAsync('mtmacro.server_url')).toBe(HOME);
    const login = n.net.seen.find((r) => r.path === '/v1/auth/login')!;
    expect(login.body).toMatchObject({
      client: 'app',
      device: { name: expect.stringMatching(/\(MacroTracker\)$/) },
    });
  });

  it('keeps the app’s name on one line, however large the text', async () => {
    await start();
    expect(screen.getByRole('header', { name: 'MacroTracker' }).props).toMatchObject({
      numberOfLines: 1,
      adjustsFontSizeToFit: true,
    });
  });

  it.each([
    ['not an address', 'http://', PASSWORD, /^Enter the server address/],
    ['some other website', 'http://router', PASSWORD, /no MacroTracker server at router/],
    ['a server without this API', AWAY, PASSWORD, /too old for this app/],
    ['the wrong password', HOME, 'nope', /^Wrong email or password/],
    ['no answer', 'http://nowhere:1', PASSWORD, /^No answer from nowhere:1/],
  ])('%s: says what’s wrong', async (_, server, password, message) => {
    await start();
    n.net.at.set('http://router', 'page');
    n.away.tooOld = true;
    await type('Server', server);
    await type('Email', ME);
    await type('Password', password);
    await press('sign-in-submit');
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen).toHavePathname('/sign-in');
    // The password goes only to a server that's been checked.
    if (server !== HOME) expect(n.net.seen.some((r) => r.path === '/v1/auth/login')).toBe(false);
  });

  it('an invitation, pasted, sets the password and signs in', async () => {
    await start();
    addAccount(n.home, 'new@example.com', OTHER, '00000000-0000-4000-8000-0000000000aa');
    n.home.links.set('hash+0123456789', { type: 'invite', email: 'new@example.com' });
    await type('Server', `${HOME}/accept-invite#type=invite&token_hash=hash%2B0123456789`);
    expect(screen.getByLabelText(`Server: ${HOME}`)).toBeTruthy();
    await type('New Password', 'short');
    await press('link-submit');
    expect(screen.getByRole('alert')).toHaveTextContent('Use at least 10 characters.');
    await type('New Password', 'long enough');
    await type('Confirm', 'long enougj');
    await press('link-submit');
    expect(screen.getByRole('alert')).toHaveTextContent('The passwords don’t match.');
    await type('Confirm', 'long enough');
    await press('link-submit');
    expect(screen).toHavePathname('/setup');
    expect(await session()).toMatchObject({ email: 'new@example.com', userId: OTHER });
  });

  it('a link can open the app; one already used says so, and the form is still there', async () => {
    const link = `${HOME}/reset-password#type=recovery&token_hash=0123456789`;
    await start(`/sign-in?link=${encodeURIComponent(link)}`);
    expect(screen.getByText(/^Choose a new password/)).toBeTruthy();
    await type('New Password', 'long enough');
    await type('Confirm', 'long enough');
    await press('link-submit');
    expect(screen.getByRole('alert')).toHaveTextContent(/expired or was already used/);
    await pressRow('Use Email and Password');
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });
});

describe('Sign Out', () => {
  it('says how many changes haven’t synced and that they stay; Cancel stays signed in', async () => {
    await changeOffline('Dal');
    await open('/account');
    answer = 'cancel';
    await press('settings-sign-out');
    expect(alert.mock.calls[0]![1]).toBe(
      '1 change hasn’t synced. It stays on this phone, and syncs when you sign in to this account again.',
    );
    expect(await session()).not.toBeNull();
    answer = 'action';
    await press('settings-sign-out');
    expect(screen).toHavePathname('/sign-in');
    expect(await session()).toBeNull();
    expect(outbox()).toHaveLength(1);
  });

  it('with everything synced it doesn’t ask', async () => {
    await open('/account');
    await press('settings-sign-out');
    expect(alert).not.toHaveBeenCalled();
    expect(n.home.live()).toEqual([]);
  });
});

it('About names the build and opens where the food data comes from', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await open('/about');
  expect(screen.getByTestId('about-version')).toBeTruthy();
  expect(screen.getByLabelText(/^Commit: /)).toBeTruthy();
  await pressRow(/^Open Food Facts, Open Database License/);
  expect(openURL).toHaveBeenCalledWith('https://openfoodfacts.org');
  expect(screen.getByRole('button', { name: /^USDA FoodData Central, Public domain/ })).toBeTruthy();
});
