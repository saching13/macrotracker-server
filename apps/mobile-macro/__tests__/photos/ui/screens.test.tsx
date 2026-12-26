import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { UPLOADS_KEY } from '@macrotracker/mobile-photos/core';
import type { PhotoRow } from '@macrotracker/mobile-photos';
import type { SyncTable } from '@macrotracker/shared';
import { router } from 'expo-router';
import { act, fireEvent, screen, within } from 'expo-router/testing-library';
import type { MenuComponentProps } from '@expo/ui/community/menu';
import type { ComponentType, ReactNode } from 'react';
import { Alert, Dimensions, Linking, StyleSheet } from 'react-native';
import { prefs } from '../../../src/db/schema';
import { device_kv } from '../../../src/photos/db/schema';
import { photoDomain } from '../../../src/photos/domain';
import { readPref } from '../../../src/prefs/prefs';
import { macroDomain } from '../../../src/sync/domain';
import type * as LatestModule from '../../../src/photos/ui/latest-photos';
import { ACCOUNT, openDb } from '../../../test/app';
import { answerAlerts, button, doublePress, openApp, press, wait } from '../../../test/log-kit';
import { OTHER, startNetwork } from '../../../test/network';
import {
  camera,
  clearPhone,
  hashOf,
  image,
  openPhotosDb,
  photoFiles,
  photoRow,
  photoRows,
  picked,
} from '../../../test/photo-kit';
import { dataOver, type PlanSeed, seedPlan } from '../../../test/plan-rows';

/*
 * The photo screens in the real app, over databases in memory. It's Tuesday,
 * December 22, 2026, 4:20 PM where the phone is. Generated images only.
 */

jest.mock(
  'expo-secure-store',
  () => jest.requireActual<{ secureStore: object }>('../../../test/app').secureStore,
);
jest.mock('../../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<{ openDb: () => unknown }>('../../../test/app').openDb(),
}));
jest.mock('../../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<{ bundledFoods: object }>('../../../test/app').bundledFoods,
}));
jest.mock('@macrotracker/native-ui', () => {
  const real = jest.requireActual<{ kit: { HeaderActions: (p: object) => ReactNode } }>(
    '../../../test/kit',
  ).kit;
  const { MenuView } = jest.requireActual<{ MenuView: ComponentType<MenuComponentProps> }>(
    '../../../jest/expo-ui-menu',
  );
  // The bar's menus too: each item can be chosen.
  return {
    ...real,
    HeaderActions: (p: { actions: { menu?: { key: string; title: string; onPress: () => void }[] }[] }) => (
      <>
        {real.HeaderActions(p)}
        {p.actions.map(({ menu }) =>
          menu ? (
            <MenuView
              key="menu"
              actions={menu.map((i) => ({ id: i.key, title: i.title }))}
              onPressAction={(e) => menu.find((i) => i.key === e.nativeEvent.event)?.onPress()}
            />
          ) : null,
        )}
      </>
    ),
  };
});
/** The system's date pickers on the screen, by their testID. */
const mockPickers: Record<
  string,
  { value: Date; maximumDate?: Date; onValueChange: (e: object, d: Date) => void }
> = {};
jest.mock('@expo/ui/community/datetime-picker', () => ({
  __esModule: true,
  default: (p: { testID: string } & (typeof mockPickers)[string]) => {
    mockPickers[p.testID] = p;
    return null;
  },
}));
const mockShare = jest.fn<Promise<void>, [string, object?]>();
jest.mock('expo-sharing', () => ({
  isAvailableAsync: async () => true,
  shareAsync: (...a: [string, object?]) => mockShare(...a),
}));
const PICTURE = '/tmp/ReactNative/1.jpg';
const mockRelease = jest.fn();
jest.mock('react-native-view-shot', () => ({
  captureRef: async () => PICTURE,
  releaseCapture: (uri: string) => mockRelease(uri),
}));

const TODAY = '2026-12-22';
const DAY = (s: string) => new Date(`${s}T12:00:00`);
let n: Awaited<ReturnType<typeof startNetwork>>;
let raw: Awaited<ReturnType<typeof openPhotosDb>>;
let warn: jest.SpyInstance;
let error: jest.SpyInstance;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 16, 20) });
  mockShare.mockReset().mockResolvedValue(undefined);
  mockRelease.mockClear();
  for (const k of Object.keys(mockPickers)) delete mockPickers[k];
  await clearPhone();
  n = await startNetwork();
  raw = await openPhotosDb();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  error = jest.spyOn(console, 'error');
});
afterEach(() => {
  // Nothing of a photo is ever logged.
  for (const call of [...warn.mock.calls, ...error.mock.calls]) {
    expect(call.map(String).join(' ')).not.toMatch(/[0-9a-f]{64}|file:|secret note/);
  }
  jest.restoreAllMocks();
});

/** The diary's data, this account's. */
const diary = async (plan: PlanSeed = {}) => {
  const db = (await openDb()) as SyncDb;
  const store = new SqliteStore<SyncTable>(db, macroDomain, { uuid: () => crypto.randomUUID() });
  const data = dataOver(db, store, { accountId: ACCOUNT });
  await seedPlan(data, { intakes: null, ...plan });
  return data;
};
/** Metrics, as another device would have measured them. */
const measure = async (data: Awaited<ReturnType<typeof diary>>, rows: [string, string, number][]) =>
  data.write(
    rows.map(([metric, local_date, value], i) => ({
      table: 'body_metric_entries' as const,
      op: 'upsert' as const,
      row: {
        id: `metric-${i}`,
        metric,
        local_date,
        value,
        source: 'manual',
        health_uuid: null,
        created_at: `${local_date}T07:00:00.000Z`,
      } as never,
    })),
  );
let made = 0;
/** Photos with their images on this phone. */
const keep = async (rows: PhotoRow[], accountId = ACCOUNT) => {
  const store = new SqliteStore(raw, photoDomain, { uuid: () => `op-${made++}` });
  await store.write(
    rows.map((row) => ({ table: 'fit_progress_photos' as const, op: 'upsert' as const, row })),
    { accountId },
  );
};
const photo = (seed: number, id: string, date: string, more: Partial<PhotoRow> = {}) => {
  photoFiles.map.set(hashOf(seed), image(seed));
  return photoRow(seed, { id, date, ...more });
};
/** The title in the bar, which the system draws. */
const titled = (title: string) => screen.root!.queryAll((e) => e.props.title === title).length > 0;
const text = (t: string | RegExp) => screen.queryAllByText(t).length > 0;
const item = async (name: string) => {
  await fireEvent.press(screen.getAllByRole('menuitem', { name }).at(-1)!);
  await wait(100);
};
const thumbs = () =>
  screen
    .queryAllByRole('button', { name: /^(Front|Side|Back) photo/ })
    .map((b) => b.props.accessibilityLabel as string);

describe('Photos', () => {
  it('renders only what’s near the screen, of 300 photos', async () => {
    await diary();
    photoFiles.map.set(hashOf(1), image(1));
    await keep(
      Array.from({ length: 300 }, (_, i) =>
        photoRow(1, {
          id: `p${i}`,
          date: new Date(DAY(TODAY).getTime() - i * 864e5).toISOString().slice(0, 10),
        }),
      ),
    );
    await openApp('/photos');
    expect(thumbs()[0]).toBe('Front photo, Dec 22');
    expect(thumbs().length).toBeLessThan(60);
  });

  it('opens a photo, and Compare on the pose shown', async () => {
    await diary();
    await keep([photo(1, 'a', '2026-11-01'), photo(2, 'b', TODAY)]);
    await openApp('/photos');
    await press('Front photo, Dec 22');
    expect(screen).toHavePathname('/photos/b');
    await act(async () => router.back());
    await fireEvent.press(screen.getByRole('tab', { name: 'Front' }));
    await press('Compare');
    expect(screen).toHavePathname('/compare');
    expect(screen.getByLabelText(/^Before: Front photo, Nov 1/)).toBeTruthy();
  });

  it('goes through the photos of the pose shown, each with its day’s numbers and Edit', async () => {
    await diary();
    await keep([
      photo(1, 'a', '2026-11-01'),
      photo(2, 's', '2026-12-01', { pose: 'side' }),
      photo(3, 'b', TODAY),
    ]);
    await openApp('/photos');
    await fireEvent.press(screen.getByRole('tab', { name: 'Front' }));
    await press('Front photo, Dec 22');
    expect(text('1 of 2')).toBe(true);
    await press('Next Photo');
    expect(text('Sun, Nov 1')).toBe(true);
    await press('Edit');
    expect(screen).toHavePathname('/photo');
    expect(screen).toHaveSearchParams({ id: 'a' });
  });

  it('adds one photo from two quick taps on Save, on the day chosen, without its metadata', async () => {
    await diary();
    camera.next = { kind: 'picked', photo: picked(5) };
    await openApp('/photos');
    await item('Choose Photo');
    expect(screen).toHavePathname('/photo');
    expect(titled('New Photo')).toBe(true);
    // The most a date can be is today.
    expect(mockPickers['photo-date']!.maximumDate!.getDate()).toBe(22);
    await act(async () => mockPickers['photo-date']!.onValueChange({}, DAY('2026-12-01')));
    await fireEvent.press(screen.getByRole('tab', { name: 'Side' }));
    await doublePress('Save');
    await wait(200);
    expect(photoRows(raw)).toEqual([
      expect.objectContaining({ pose: 'side', date: '2026-12-01', blob_sha256: hashOf(5) }),
    ]);
    expect(screen).toHavePathname('/photos');
  });

  it('asks before a new photo that isn’t saved is lost', async () => {
    await diary();
    camera.next = { kind: 'picked', photo: picked(5) };
    await openApp('/photos');
    await item('Take Photo');
    const titles = answerAlerts('Cancel');
    await press('Cancel');
    expect(titles).toEqual(['Discard Changes?']);
    expect(screen).toHavePathname('/photo');
  });

  it.each([
    ['Take Photo', 'No Access to the Camera'],
    ['Choose Photo', 'No Access to Your Photos'],
  ])('%s without access says so and opens Settings', async (what, title) => {
    await diary();
    camera.next = { kind: 'denied' };
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    settings.mockClear();
    await openApp('/photos');
    let titles = answerAlerts('Cancel');
    await item(what);
    expect(titles).toEqual([title]);
    expect(settings).not.toHaveBeenCalled();
    titles = answerAlerts('Open Settings');
    await item(what);
    expect(titles).toEqual([title]);
    expect(settings).toHaveBeenCalledTimes(1);
    expect(screen).toHavePathname('/photos');
  });

  it('offers the poses chosen on this phone', async () => {
    const data = await diary();
    data.db
      .insert(prefs)
      .values({ key: 'photo_poses', value: ['back'] })
      .run();
    await keep([photo(1, 'a', TODAY)]);
    camera.next = { kind: 'picked', photo: picked(5) };
    await openApp('/photos');
    expect(screen.queryByRole('tab', { name: 'Side' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Back' })).toBeTruthy();
    await item('Take Photo');
    await press('Save');
    await wait(200);
    expect(photoRows(raw).find((r) => r.id !== 'a')).toMatchObject({ pose: 'back' });
  });

  it('a server without photos: one line, nothing about uploads or the server seeing them', async () => {
    n.photos.served = false;
    await diary();
    await keep([photo(1, 'a', TODAY)]);
    camera.next = { kind: 'picked', photo: picked(5) };
    await openApp('/photos');
    await wait(500);
    expect(screen.getAllByText('Photos stay on this phone. Your server doesn’t store them.')).toHaveLength(1);
    expect(text(/upload/i)).toBe(false);
    await item('Take Photo');
    expect(text(/your server/)).toBe(false);
    answerAlerts('Discard Changes');
    await press('Cancel');
    await press('Front photo, Dec 22');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await press('Delete Photo');
    expect(alert.mock.calls.at(-1)![1]).toBe('It’s only on this phone, so you can’t get it back.');
  });

  it('a photo the server refused is named, and stays counted', async () => {
    n.photos.refuse = 'invalid_image';
    await diary();
    await keep([photo(1, 'a', TODAY)]);
    raw
      .insert(device_kv)
      .values({
        key: UPLOADS_KEY,
        value: {
          paused: false,
          items: [{ sha256: hashOf(1), content_type: 'image/jpeg', attempts: 0, next_at: 0, error: null }],
        },
      })
      .run();
    await openApp('/photos');
    await wait(500);
    expect(button(/^Couldn’t Upload: Front photo, Dec 22/)).toBeTruthy();
    expect(button('Try Again')).toBeTruthy();
    expect(text('Dismiss')).toBe(false);
  });

  it('edits a photo, and deletes it once from two quick taps', async () => {
    await diary();
    await keep([photo(1, 'a', '2026-12-01', { note: 'secret note' })]);
    await openApp('/photos');
    await press('Front photo, Dec 1');
    await press('Edit');
    expect(titled('Edit Photo')).toBe(true);
    await fireEvent.press(screen.getByRole('tab', { name: 'Back' }));
    await press('Save');
    await wait(100);
    expect(photoRows(raw)[0]).toMatchObject({ pose: 'back', note: 'secret note' });
    expect(screen).toHavePathname('/photos/a');
    const titles = answerAlerts('Delete Photo');
    await doublePress('Delete Photo');
    await wait(200);
    expect(titles).toEqual(['Delete This Photo?']);
    expect(photoRows(raw)).toEqual([]);
    expect(screen).toHavePathname('/photos');
  });
});

describe('photos that can’t be shown', () => {
  it('another account’s: says whose and offers nothing that would lose them', async () => {
    await diary();
    await keep([photo(1, 'a', TODAY)], OTHER);
    await openApp('/photos');
    expect(text(/belong to another account/)).toBe(true);
    expect(thumbs()).toEqual([]);
    expect(screen.queryByRole('menuitem', { name: 'Take Photo' })).toBeNull();
    expect(photoRows(raw)).toHaveLength(1);
  });
});

describe('the numbers with a photo', () => {
  it('are the weight trend and the waist by its day, with the day of an earlier waist', async () => {
    const data = await diary({ days: 40 });
    await measure(data, [
      ['waist', '2026-12-01', 84],
      ['waist', '2026-12-20', 82.5],
    ]);
    await keep([photo(1, 'old', '2026-10-01'), photo(2, 'a', '2026-12-01'), photo(3, 'b', '2026-12-10')]);
    await openApp('/photos/a');
    expect(text(/^Trend \d\d\.\d kg · Waist 84\.0 cm$/)).toBe(true);
    await act(async () => router.navigate('/photos/b'));
    await wait(100);
    expect(text(/^Trend \d\d\.\d kg · Waist 84\.0 cm \(Dec 1\)$/)).toBe(true);
    await act(async () => router.navigate('/photos/old'));
    await wait(100);
    expect(screen.getAllByText(/^Trend/)).toHaveLength(2);
  });
});

describe('Compare', () => {
  const pair = () =>
    keep([
      photo(1, 'a', '2026-09-20'),
      photo(2, 'b', '2026-11-25'),
      photo(3, 'c', '2026-12-14'),
      photo(4, 'd', TODAY),
    ]);
  const before = () => screen.getByLabelText(/^Before: /).props.accessibilityLabel as string;

  it('has the old app’s presets, the goal’s start while there’s a goal', async () => {
    await diary({ goal: { start_date: '2026-11-26' } });
    await pair();
    await openApp('/compare');
    await item('Last Week');
    expect(before()).toMatch(/Dec 14/);
    await item('Last Month');
    expect(before()).toMatch(/Nov 25/);
    await item('Last 3 Months');
    expect(before()).toMatch(/Sep 20/);
    await item('Since Goal Start');
    expect(before()).toMatch(/Nov 25/);
  });

  it('has no goal preset without a goal', async () => {
    await diary({ goal: null, program: null });
    await openApp('/compare');
    expect(screen.queryByRole('menuitem', { name: 'Since Goal Start' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Choose Dates…' })).toBeTruthy();
  });

  it('lists what changed between the photos’ days, with the day of each value', async () => {
    const data = await diary({ days: 40 });
    await measure(data, [
      ['waist', '2026-11-20', 86],
      ['waist', '2026-12-20', 84.5],
      ['body_fat', '2026-11-20', 20],
      ['hips', '2026-12-20', 100],
    ]);
    await keep([photo(1, 'a', '2026-11-25'), photo(2, 'b', TODAY)]);
    await openApp('/compare');
    const changes = screen.getByRole('header', { name: 'Changes' });
    expect(changes).toBeTruthy();
    expect(
      screen.getByLabelText(
        /^Weight Trend: −\d\.\d kg, From \d\d\.\d kg \(Nov 25\) to \d\d\.\d kg \(Dec 22\)$/,
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Waist: −1.5 cm, From 86.0 cm (Nov 20) to 84.5 cm (Dec 20)')).toBeTruthy();
    expect(screen.getByLabelText('Body Fat, Nothing newer than 20.0% (Nov 20)')).toBeTruthy();
    // Hidden.
    expect(screen.queryByLabelText(/^Hips/)).toBeNull();
  });

  it('is in pounds and inches when the person is', async () => {
    const data = await diary({ days: 40, profile: { unit_mass: 'lb' } });
    await measure(data, [
      ['waist', '2026-11-20', 86.36],
      ['waist', '2026-12-20', 83.82],
    ]);
    await keep([photo(1, 'a', '2026-11-25'), photo(2, 'b', TODAY)]);
    await openApp('/compare');
    expect(screen.getByLabelText('Waist: −1.0 in, From 34.0 in (Nov 20) to 33.0 in (Dec 20)')).toBeTruthy();
    expect(screen.getByLabelText(/^Weight Trend: −\d\.\d lb/)).toBeTruthy();
    expect(screen.queryByLabelText(/\d (kg|cm)\b/)).toBeNull();
  });

  it('without photos, still has the changes: a month’s, or those of dates chosen', async () => {
    const data = await diary({ days: 60 });
    await measure(data, [
      ['waist', '2026-10-20', 87],
      ['waist', '2026-12-10', 84],
    ]);
    await openApp('/photos');
    await press('Compare');
    expect(text(/takes two photos/)).toBe(true);
    expect(screen.getByLabelText('Compare With: Last Month')).toBeTruthy();
    expect(screen.getByLabelText(/^Waist: −3\.0 cm, .*\(Oct 20\).*\(Dec 10\)$/)).toBeTruthy();
    await item('Choose Dates…');
    expect(mockPickers['compare-from']!.value.getDate()).toBe(22);
    await act(async () => mockPickers['compare-from']!.onValueChange({}, DAY('2026-10-25')));
    await act(async () => mockPickers['compare-to']!.onValueChange({}, DAY('2026-11-30')));
    await press('Done');
    expect(screen.getByLabelText('Compare With: Oct 25 – Nov 30')).toBeTruthy();
    expect(screen.getByLabelText('Waist, Nothing newer than 87.0 cm (Oct 20)')).toBeTruthy();
    // Canceled, they stay.
    await item('Choose Dates…');
    await act(async () => mockPickers['compare-from']!.onValueChange({}, DAY('2026-12-01')));
    await press('Cancel');
    expect(screen.getByLabelText('Compare With: Oct 25 – Nov 30')).toBeTruthy();
  });

  it('Choose Dates shows the photos nearest to them', async () => {
    await diary();
    await pair();
    await openApp('/compare');
    await item('Choose Dates…');
    await act(async () => mockPickers['compare-to']!.onValueChange({}, DAY('2026-11-30')));
    await press('Done');
    expect(before()).toMatch(/Sep 20/);
    expect(screen.getByLabelText(/^After: Front photo, Nov 25/)).toBeTruthy();
  });

  it('before the first sync says why there’s no trend', async () => {
    await diary({ synced: false });
    n.net.at.clear();
    await openApp('/compare');
    expect(
      screen.getByLabelText('Weight Trend, Appears once your whole account is on this phone'),
    ).toBeTruthy();
  });
});

describe('sharing a comparison', () => {
  const hidden = { includeHiddenElements: true };
  const start = async () => {
    const data = await diary({ days: 40 });
    await measure(data, [
      ['waist', '2026-11-20', 86],
      ['waist', '2026-12-22', 84.5],
    ]);
    await keep([photo(1, 'a', '2026-11-25'), photo(2, 'b', TODAY)]);
    await openApp('/compare');
  };
  /** Shares, and gives the texts in the picture. */
  const share = async () => {
    await press('Share');
    const picture = within(screen.getByTestId('compare-picture', hidden));
    const words = picture.getAllByText(/./, hidden).map((t) => t.children.join(''));
    for (const i of picture.getAllByTestId('picture-image', hidden)) await fireEvent(i, 'load');
    await wait(100);
    return words;
  };

  it('has the photos and their dates, and the changes only once switched on', async () => {
    await start();
    expect(await share()).toEqual(['Nov 25, 2026', 'Dec 22, 2026']);
    expect(mockShare).toHaveBeenCalledWith(
      `file://${PICTURE}`,
      expect.objectContaining({ mimeType: 'image/jpeg' }),
    );
    expect(mockRelease.mock.calls).toEqual([[PICTURE]]);
    await fireEvent(screen.getByLabelText('Include Weight and Waist Change'), 'valueChange', true);
    expect(await share()).toEqual([
      'Nov 25, 2026',
      'Dec 22, 2026',
      expect.stringMatching(/^Weight Trend −\d\.\d kg$/),
      // Not measured on the photo's day.
      'Waist −1.5 cm (Nov 20, 2026 to Dec 22, 2026)',
    ]);
  });

  it('deletes the picture after an error too, and says so without its path', async () => {
    await start();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockShare.mockRejectedValueOnce(new Error(`no ${PICTURE}`));
    await share();
    expect(alert.mock.calls.map((c) => c.slice(0, 2))).toEqual([['Couldn’t Share the Picture', undefined]]);
    expect(mockRelease.mock.calls).toEqual([[PICTURE]]);
  });

  it('keeps the picture until sharing ends', async () => {
    await start();
    let end = () => undefined as void;
    mockShare.mockReturnValueOnce(new Promise((r) => (end = r)));
    await share();
    expect(mockRelease).not.toHaveBeenCalled();
    end();
    await wait(50);
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });
});

describe('Photo Poses', () => {
  const poses = async () => readPref((await openDb()) as SyncDb, 'photo_poses');
  const flip = async (name: string, on: boolean) => {
    await fireEvent(screen.getByLabelText(name), 'valueChange', on);
    await wait(50);
  };
  it('switches poses on and off, and keeps one', async () => {
    await diary();
    await openApp('/photo-poses');
    await flip('Side', false);
    await flip('Front', false);
    expect(await poses()).toEqual(['back']);
    await flip('Back', false);
    expect(await poses()).toEqual(['back']);
    expect(screen.getByRole('alert')).toHaveTextContent('Keep at least one pose.');
    expect(screen.getByLabelText('Back').props.value).toBe(true);
    await flip('Front', true);
    expect(await poses()).toEqual(['front', 'back']);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the latest photos on Body', () => {
  // Task 5 puts them on Body; here they're on a screen of their own.
  const latest = async () => {
    const { LatestPhotos } = jest.requireActual<typeof LatestModule>('../../../src/photos/ui/latest-photos');
    mockAlone = <LatestPhotos />;
    await openApp('/body');
  };
  afterEach(() => (mockAlone = null));

  it('shows three, and opens one, all of them, Compare and a new one', async () => {
    await diary();
    await keep([
      photo(1, 'a', '2026-09-20'),
      photo(2, 'b', '2026-11-25'),
      photo(3, 'c', '2026-12-14'),
      photo(4, 'd', TODAY),
    ]);
    camera.next = { kind: 'picked', photo: picked(5) };
    await latest();
    expect(thumbs()).toEqual(['Front photo, Dec 22', 'Front photo, Dec 14', 'Front photo, Nov 25']);
    for (const [name, path] of [
      ['Front photo, Dec 14', '/photos/c'],
      ['All Photos', '/photos'],
      ['Compare', '/compare'],
    ] as const) {
      await press(name);
      expect(screen).toHavePathname(path);
      await act(async () => router.dismissTo('/body'));
      await wait(50);
    }
    await item('Take Photo');
    expect(screen).toHavePathname('/photo');
  });

  it('puts them two to a row at the largest text sizes', async () => {
    Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 3 } });
    await diary();
    await keep([photo(1, 'a', '2026-09-20'), photo(2, 'b', '2026-11-25'), photo(3, 'c', TODAY)]);
    await latest();
    expect(thumbs()).toHaveLength(3);
    expect(StyleSheet.flatten(button(/^Front photo, Dec 22/).props.style).width).toBe(159);
  });

  it('says when there are none, and still has Compare', async () => {
    await diary();
    await latest();
    expect(text('No progress photos yet.')).toBe(true);
    expect(screen.getByRole('menuitem', { name: 'Choose Photo' })).toBeTruthy();
    expect(button('Compare')).toBeTruthy();
  });
});
let mockAlone: ReactNode = null;
jest.mock('../../../src/body/body-screen', () => ({ BodyScreen: () => mockAlone }));
