import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { CIRCUMFERENCES } from '@macrotracker/shared';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert, Dimensions, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PhotosProvider } from '../../src/photos/provider';
import { UPLOADS_KEY } from '@macrotracker/mobile-photos/core';
import { CompareScreen } from '../../src/photos/ui/compare-screen';
import { CompareSlider } from '@macrotracker/mobile-photos';
import { PhotoEditScreen } from '../../src/photos/ui/photo-edit';
import { PhotoViewScreen } from '../../src/photos/ui/photo-view';
import { PhotosScreen } from '../../src/photos/ui/photos-screen';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import type { ProgressPhotoRow } from '../../src/workout/types';
import { FakePhotoServer, MemoryFiles, jpeg, sha256, sha256Sync } from '../../test/photos';
import { ManualClock, settle } from '../../test/timers';
import { type WorkoutPhone, workoutPhone } from '../../test/workout';

/*
 * The photo screens on a phone (in-memory SQLite and photo files, a fake
 * photo server); the camera, the re-encode and the navigator are stubs.
 */

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ push: mockPush, back: mockBack }),
  useIsFocused: () => true,
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
  digest: jest.fn(),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
}));
jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: { JPEG: 'jpeg' } }));
jest.mock('expo-image-picker', () => ({}));

let mockLive: LiveWorkout | null = null;
jest.mock('../../src/workout/provider', () => {
  const { useSyncExternalStore } = jest.requireActual<{ useSyncExternalStore: typeof UseStore }>('react');
  return {
    useLiveWorkout: () => {
      const live = mockLive!;
      return { live, snap: useSyncExternalStore(live.subscribe, live.getSnapshot) };
    },
  };
});
let mockDb: unknown = null;
let mockStore: unknown = null;
const mockSyncStatus = { phase: 'idle', lastSyncedAt: null as number | null };
jest.mock('../../src/sync/provider', () => ({
  useLocalData: () => ({ db: mockDb, store: mockStore }),
  useSyncStatus: () => mockSyncStatus,
}));
const mockSession = { signedIn: true, api: {}, userId: 'user-1' };
jest.mock('../../src/session', () => ({ useSession: () => mockSession }));
let mockServer: FakePhotoServer;
jest.mock('@macrotracker/mobile-photos/transport', () => ({
  ...jest.requireActual<object>('@macrotracker/mobile-photos/transport'),
  apiPhotoTransport: () => mockServer,
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const TUE = '2026-12-01';

let p: WorkoutPhone;
let clock: ManualClock;
let files: MemoryFiles;
const encoded = jpeg({ exif: true, width: 1536, height: 2048 });
const clean = jpeg({ width: 1536, height: 2048 });
const resize = jest.fn(async (_uri: string) => encoded);

/** Something under the provider (it runs without any screen). */
const PhotosSectionProbe = () => null;

const show = (ui: ReactNode) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <PhotosProvider files={files} sha256={sha256} resize={resize}>
        {ui}
      </PhotosProvider>
    </SafeAreaProvider>,
  );

const H = (c: string) => c.repeat(64);
const photoRow = (
  id: string,
  date: string,
  pose: ProgressPhotoRow['pose'],
  sha: string,
): ProgressPhotoRow => ({
  id,
  date,
  pose,
  blob_sha256: sha,
  width: 1536,
  height: 2048,
  content_type: 'image/jpeg',
  note: null,
});
const seedPhotos = (rows: ProgressPhotoRow[]) =>
  p.seed(rows.map((row): LocalWrite => ({ table: 'fit_progress_photos', op: 'upsert', row: { ...row } })));
/** An image on this phone; its hash. */
const image = async (seed: number) => {
  const img = jpeg({ seed });
  await files.write(sha256Sync(img), img);
  return sha256Sync(img);
};
const button = (name: string) => screen.getByRole('button', { name });
const thumbs = () =>
  screen
    .getAllByRole('button')
    .map((b) => b.props.accessibilityLabel as string)
    .filter((l) => /\bphoto.*, /i.test(l) && !/^(Before|After):/.test(l));
/** Photos deleted on another phone, as a sync brings it. */
const deletedElsewhere = async (...ids: string[]) => {
  await p.seed(ids.map((id): LocalWrite => ({ table: 'fit_progress_photos', op: 'delete', id })));
  await act(async () => {
    await p.live.load();
  });
  await flush();
};
const settings = (modules: Record<string, boolean>): LocalWrite => ({
  table: 'fit_settings',
  op: 'upsert',
  row: {
    id: 'me',
    modules,
    unit_weight: 'kg',
    unit_distance: 'km',
    unit_length: 'cm',
    weight_step: 2.5,
    weight_step_unit: 'kg',
    warmup_scheme: null,
    goal_weight_min_kg: null,
    goal_weight_max_kg: null,
    default_rest_seconds: null,
  },
});

beforeAll(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(`${TUE}T12:00:00`));
});
afterAll(() => jest.restoreAllMocks());
let alert: jest.SpyInstance;
let answer: 'cancel' | 'action';
beforeEach(async () => {
  answer = 'action';
  alert = jest
    .spyOn(Alert, 'alert')
    .mockClear()
    .mockImplementation((_t, _m, b) =>
      b?.find((x) => (x.style === 'cancel') === (answer === 'cancel'))?.onPress?.(),
    );
  mockPush.mockClear();
  mockBack.mockClear();
  resize.mockClear();
  clock = new ManualClock();
  p = await workoutPhone(clock, { localDate: TUE });
  mockLive = p.live;
  mockDb = p.db;
  mockStore = p.store;
  // The local data is the signed-in account's (sync claimed it).
  await p.store.claim('user-1');
  files = new MemoryFiles();
  mockServer = new FakePhotoServer();
});
afterEach(() => p.live.stop());

const flush = async () => {
  await act(async () => {
    await settle();
  });
};

describe('Photos', () => {
  const library = (uri: string) => async () =>
    ({ kind: 'picked', photo: { uri, width: 3024, height: 4032 } }) as const;

  it('shows the photos by day, newest first, and opens one', async () => {
    await seedPhotos([
      photoRow('f1', '2025-11-01', 'front', H('1')),
      photoRow('s1', '2025-11-01', 'side', H('2')),
      photoRow('f2', TUE, 'front', H('3')),
    ]);
    await p.live.load();
    await show(<PhotosScreen />);
    await flush();
    expect(screen.getAllByRole('header').map((h) => h.children[0])).toEqual(['Today', 'Sat, Nov 1, 2025']);
    expect(thumbs()).toEqual([
      'Front photo, Dec 1, not uploaded yet',
      'Front photo, Nov 1, 2025, not uploaded yet',
      'Side photo, Nov 1, 2025, not uploaded yet',
    ]);
    await fireEvent.press(screen.getByLabelText(/Side photo/));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/photos/[id]', params: { id: 's1' } });
  });

  it('filters by pose; Other shows under All', async () => {
    await seedPhotos([
      photoRow('f', TUE, 'front', H('1')),
      photoRow('s', TUE, 'side', H('2')),
      photoRow('o', TUE, 'other', H('3')),
    ]);
    await p.live.load();
    await show(<PhotosScreen />);
    await flush();
    expect(screen.getAllByRole('tab').map((t) => t.props.accessibilityState.selected)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(thumbs()).toHaveLength(3);
    await fireEvent.press(screen.getByRole('tab', { name: 'Side' }));
    expect(thumbs()).toEqual(['Side photo, Dec 1, not uploaded yet']);
    await fireEvent.press(screen.getByRole('tab', { name: 'Back' }));
    expect(screen.getByText('No photos of that pose yet.')).toBeTruthy();
  });

  it('tells apart two photos of one pose on one day', async () => {
    await seedPhotos([
      photoRow('a', TUE, 'front', await image(1)),
      photoRow('b', TUE, 'front', await image(2)),
    ]);
    await p.live.load();
    await show(<PhotosScreen />);
    await flush();
    expect(thumbs()).toEqual(['Front photo 1 of 2, Dec 1', 'Front photo 2 of 2, Dec 1']);
  });

  it('chooses a photo and opens the form with it', async () => {
    const pick = jest.fn(library('file:///1.jpg'));
    await show(<PhotosScreen pick={pick} />);
    await flush();
    expect(screen.getByText(/No progress photos yet/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Choose Photo' }));
    expect(pick).toHaveBeenCalledWith('library');
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/photos/add',
      params: { uri: 'file:///1.jpg', width: '3024', height: '4032' },
    });
  });

  it('says why the camera didn’t open, and nothing when it was canceled', async () => {
    const pick = jest.fn(async () => ({ kind: 'canceled' }) as { kind: 'canceled' | 'denied' });
    await show(<PhotosScreen pick={pick} />);
    await flush();
    const take = () => fireEvent.press(screen.getByRole('menuitem', { name: 'Take Photo' }));
    await take();
    expect(pick).toHaveBeenCalledWith('camera');
    expect(alert).not.toHaveBeenCalled();
    pick.mockResolvedValueOnce({ kind: 'denied' });
    await take();
    expect(alert.mock.calls[0]!.slice(0, 2).join(' ')).toMatch(/camera.*Settings/);
    pick.mockRejectedValueOnce(new Error('no camera'));
    await take();
    expect(alert.mock.calls[1]![0]).toBe('Couldn’t Open the Camera');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('compares once a pose has two photos, starting with the pose shown', async () => {
    await seedPhotos([photoRow('f1', '2026-10-01', 'front', H('1')), photoRow('s1', TUE, 'side', H('2'))]);
    await p.live.load();
    await show(<PhotosScreen />);
    await flush();
    expect(button('Compare')).toBeDisabled();
    await seedPhotos([photoRow('f2', TUE, 'front', H('3')), photoRow('s0', '2026-09-01', 'side', H('4'))]);
    await act(async () => {
      await p.live.load();
    });
    await fireEvent.press(button('Compare'));
    expect(mockPush).toHaveBeenLastCalledWith('/photos/compare');
    await fireEvent.press(screen.getByRole('tab', { name: 'Side' }));
    await fireEvent.press(button('Compare'));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/photos/compare',
      params: { before: 's0', after: 's1' },
    });
  });

  it('says so when photos are switched off', async () => {
    await p.seed([settings({ photos: false })]);
    await p.live.load();
    await show(<PhotosScreen />);
    await flush();
    expect(screen.getByText(/switched off/)).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Take Photo' })).toBeNull();
  });
});

describe('CompareSlider', () => {
  const before = { uri: 'file:///b', width: 1000, height: 1000, label: '2026-10-01' };
  const after = { uri: 'file:///a', width: 1000, height: 1000, label: TUE };
  const clipWidth = () =>
    StyleSheet.flatten(screen.getByTestId('compare-before').props.style).width as number;

  it('starts halfway and moves with a screen reader’s increment and decrement', async () => {
    await show(<CompareSlider before={before} after={after} width={300} maxHeight={600} />);
    const slider = screen.getByTestId('compare-slider');
    expect(clipWidth()).toBe(150);
    expect(slider.props.accessibilityValue).toMatchObject({ now: 50 });
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(clipWidth()).toBe(180);
    for (let i = 0; i < 10; i++) {
      await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    }
    expect(clipWidth()).toBe(0);
  });

  it('fits both photos into the frame whole, whatever their shapes', async () => {
    const wide = { uri: 'file:///w', width: 2000, height: 1000, label: TUE };
    await show(<CompareSlider before={before} after={wide} width={300} maxHeight={600} />);
    expect(screen.getByTestId('compare-before-image').props.resizeMode).toBe('contain');
    expect(screen.getByTestId('compare-after-image').props.resizeMode).toBe('contain');
  });

  it('follows a drag across the frame, clamped to its edges', async () => {
    await show(<CompareSlider before={before} after={after} width={300} maxHeight={600} />);
    const slider = screen.getByTestId('compare-slider');
    let at = 0;
    const touch = (x: number, from = x) => ({
      nativeEvent: { locationX: x, pageX: x, touches: [], changedTouches: [] },
      touchHistory: {
        numberActiveTouches: 1,
        indexOfSingleActiveTouch: 0,
        mostRecentTimeStamp: ++at,
        touchBank: [
          {
            touchActive: true,
            startPageX: from,
            startPageY: 0,
            startTimeStamp: 0,
            currentPageX: x,
            currentPageY: 0,
            currentTimeStamp: at,
            previousPageX: from,
            previousPageY: 0,
            previousTimeStamp: 0,
          },
        ],
      },
    });
    await fireEvent(slider, 'responderGrant', touch(60));
    expect(clipWidth()).toBe(60);
    await fireEvent(slider, 'responderMove', touch(120, 60));
    expect(clipWidth()).toBe(120);
    await fireEvent(slider, 'responderMove', touch(400, 60));
    expect(clipWidth()).toBe(300);
  });
});

describe('adding a photo', () => {
  it('saves the stripped image, its row and its upload', async () => {
    const picked = { uri: 'file:///picker/1.jpg', width: 3024, height: 4032 };
    await show(<PhotoEditScreen picked={picked} id={null} />);
    await flush();
    await fireEvent.press(screen.getByRole('tab', { name: 'Side' }));
    await fireEvent.changeText(screen.getByLabelText('Note'), 'week 4');
    await fireEvent.press(button('Save'));
    await flush();

    expect(resize).toHaveBeenCalledWith(picked.uri);
    const sha = sha256Sync(clean);
    expect(files.map.get(sha)).toEqual(clean);
    expect(await p.rows('fit_progress_photos')).toEqual([
      expect.objectContaining({ date: TUE, pose: 'side', note: 'week 4', blob_sha256: sha, width: 1536 }),
    ]);
    expect(mockServer.stored.get(sha)?.bytes).toEqual(clean);
    expect(mockBack).toHaveBeenCalled();
  });

  it('keeps the form with a message when the date is wrong', async () => {
    await show(<PhotoEditScreen picked={{ uri: 'file:///x', width: 1, height: 1 }} id={null} />);
    await flush();
    await fireEvent.changeText(screen.getByLabelText('Date'), '2026-13-01');
    await fireEvent.press(button('Save'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a date as YYYY-MM-DD');
    expect(resize).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Date').props.value).toBe('2026-13-01');
  });

  it('can be canceled, whatever it shows', async () => {
    const view = await show(<PhotoEditScreen picked={null} id={null} />);
    await flush();
    expect(screen.getByText('No photo was picked.')).toBeTruthy();
    await fireEvent.press(button('Cancel'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await view.unmount();
    await show(<PhotoEditScreen picked={{ uri: 'file:///x', width: 1, height: 1 }} id={null} />);
    await flush();
    await fireEvent.press(button('Cancel'));
    expect(mockBack).toHaveBeenCalledTimes(2);
    expect(await p.rows('fit_progress_photos')).toEqual([]);
  });
});

describe('editing a photo', () => {
  it('changes its pose, date and note', async () => {
    const row = photoRow('ph', TUE, 'front', await image(1));
    await seedPhotos([row]);
    await p.live.load();
    await show(<PhotoEditScreen picked={null} id="ph" />);
    await flush();
    expect(screen.getByText('Edit Photo')).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: 'Back' }));
    await fireEvent.changeText(screen.getByLabelText('Date'), '2026-11-30');
    await fireEvent.changeText(screen.getByLabelText('Note'), 'cut');
    await fireEvent.press(button('Save'));
    await flush();
    expect(await p.rows('fit_progress_photos')).toEqual([
      { ...row, pose: 'back', date: '2026-11-30', note: 'cut' },
    ]);
    expect(mockBack).toHaveBeenCalled();
  });

  it('keeps what was typed when saving fails, and says why', async () => {
    await seedPhotos([photoRow('ph', TUE, 'front', await image(1))]);
    await p.live.load();
    await show(<PhotoEditScreen picked={null} id="ph" />);
    await flush();
    await fireEvent.changeText(screen.getByLabelText('Note'), 'cut');
    jest.spyOn(p.live, 'save').mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.press(button('Save'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('The disk is full');
    expect(screen.getByLabelText('Note').props.value).toBe('cut');
    expect(button('Save')).toBeEnabled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('doesn’t bring back a photo deleted on another phone meanwhile', async () => {
    await seedPhotos([photoRow('ph', TUE, 'front', await image(1))]);
    await p.live.load();
    await show(<PhotoEditScreen picked={null} id="ph" />);
    await flush();
    await deletedElsewhere('ph');
    expect(screen.getByText(/It was deleted/)).toBeTruthy();
    expect(button('Save')).toBeDisabled();
    await fireEvent.press(button('Cancel'));
    expect(mockBack).toHaveBeenCalled();
  });
});

describe('viewing and deleting', () => {
  it('downloads a photo from another device, then deletes it everywhere', async () => {
    const img = jpeg({ seed: 3 });
    const sha = sha256Sync(img);
    mockServer.stored.set(sha, { bytes: img, type: 'image/jpeg' });
    await seedPhotos([photoRow('ph', TUE, 'front', sha)]);
    await p.live.load();
    await show(<PhotoViewScreen id="ph" />);
    await flush();
    expect(mockServer.calls).toContain(`GET ${sha.slice(0, 8)}`);
    expect(files.map.get(sha)).toEqual(img);
    expect(screen.getByLabelText('Front photo, Dec 1').props.source).toEqual({
      uri: `file:///photos/${sha}`,
    });

    answer = 'cancel';
    await fireEvent.press(button('Delete Photo'));
    await flush();
    expect(await p.rows('fit_progress_photos')).toHaveLength(1);
    answer = 'action';
    await fireEvent.press(button('Delete Photo'));
    await flush();
    expect(alert).toHaveBeenCalledWith(
      'Delete This Photo?',
      expect.stringMatching(/your server/),
      expect.arrayContaining([expect.objectContaining({ text: 'Delete Photo', style: 'destructive' })]),
      expect.anything(),
    );
    expect(await p.rows('fit_progress_photos')).toEqual([]);
    const outbox = await p.store.outbox(10);
    expect(outbox).toEqual([
      expect.objectContaining({ table: 'fit_progress_photos', id: 'ph', op: 'delete' }),
    ]);
    expect(files.map.has(sha)).toBe(false);
    expect(mockBack).toHaveBeenCalled();
  });

  it('queues one of this phone’s photos again when the server lost it', async () => {
    const img = jpeg({ seed: 4 });
    const sha = sha256Sync(img);
    await files.write(sha, img);
    await seedPhotos([photoRow('mine', TUE, 'back', sha)]);
    await p.live.load();
    await show(<PhotoViewScreen id="mine" />);
    await flush();
    expect(mockServer.calls).toEqual([`HEAD ${sha.slice(0, 8)}`, `PUT ${sha.slice(0, 8)}`]);
    expect(mockServer.stored.has(sha)).toBe(true);
  });

  it('offers the comparison with the oldest photo of the same pose', async () => {
    await seedPhotos([
      photoRow('old', '2026-09-01', 'front', H('1')),
      photoRow('mid', '2026-10-01', 'front', H('2')),
      photoRow('new', TUE, 'front', H('3')),
    ]);
    await p.live.load();
    await show(<PhotoViewScreen id="mid" />);
    await flush();
    await fireEvent.press(button('Compare'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/photos/compare',
      params: { before: 'old', after: 'mid' },
    });
    await fireEvent.press(button('Edit'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/photos/add', params: { id: 'mid' } });
  });

  it('says what comparing needs when it’s the only one of its pose', async () => {
    await seedPhotos([photoRow('one', TUE, 'back', H('1'))]);
    await p.live.load();
    await show(<PhotoViewScreen id="one" />);
    await flush();
    expect(button('Compare')).toBeDisabled();
    expect(screen.getByText('Take another back photo to compare them.')).toBeTruthy();
  });

  it('tries again to download a photo that couldn’t be (offline)', async () => {
    const img = jpeg({ seed: 3 });
    const sha = sha256Sync(img);
    mockServer.stored.set(sha, { bytes: img, type: 'image/jpeg' });
    mockServer.offline = true;
    await seedPhotos([photoRow('ph', TUE, 'front', sha)]);
    await p.live.load();
    await show(<PhotoViewScreen id="ph" />);
    await flush();
    expect(screen.getByText(/Check the connection/)).toBeTruthy();
    mockServer.offline = false;
    await fireEvent.press(button('Try Again'));
    await flush();
    expect(screen.getByLabelText('Front photo, Dec 1').props.source).toEqual({
      uri: `file:///photos/${sha}`,
    });
    expect(screen.queryByText('Try Again')).toBeNull();
  });

  it('stays, saying why, when a photo couldn’t be deleted', async () => {
    await seedPhotos([photoRow('ph', TUE, 'front', await image(1))]);
    await p.live.load();
    await show(<PhotoViewScreen id="ph" />);
    await flush();
    jest.spyOn(p.live, 'save').mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.press(button('Delete Photo'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('The disk is full');
    expect(button('Delete Photo')).toBeEnabled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('says so when the photo is deleted on another phone while open', async () => {
    await seedPhotos([photoRow('ph', TUE, 'front', await image(1))]);
    await p.live.load();
    await show(<PhotoViewScreen id="ph" />);
    await flush();
    await deletedElsewhere('ph');
    expect(screen.getByText(/It was deleted/)).toBeTruthy();
    expect(screen.queryByText('Delete Photo')).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe('Compare', () => {
  const side = (which: 'Before' | 'After') => screen.getByLabelText(new RegExp(`^${which}: `));
  const label = (which: 'Before' | 'After') => side(which).props.accessibilityLabel as string;
  const both = () => [label('Before'), label('After')];
  const measured = (id: string, date: string, bf: number | null): LocalWrite => ({
    table: 'fit_body_measurements',
    op: 'upsert',
    row: {
      ...Object.fromEntries(
        [...CIRCUMFERENCES, 'lean_mass_kg'].map((k) => [k, k === 'waist_cm' ? 80 : null]),
      ),
      id,
      date,
      bf_percent: bf,
    } as LocalWrite extends { row: infer R } ? R : never,
  });
  beforeEach(async () => {
    await seedPhotos([
      photoRow('f1', '2025-09-01', 'front', await image(1)),
      photoRow('f2', '2026-10-01', 'front', await image(2)),
      photoRow('f3', TUE, 'front', await image(3)),
      photoRow('s1', '2026-10-01', 'side', await image(4)),
      photoRow('s2', TUE, 'side', await image(5)),
      photoRow('b1', TUE, 'back', await image(6)),
    ]);
    await p.live.load();
  });

  it('starts with the oldest and newest of a pose side by side, with the body fat of each day', async () => {
    await p.seed([measured('m1', '2025-09-01', 22.5), measured('m2', '2026-11-30', 18)]);
    await p.live.load();
    await show(<CompareScreen />);
    await flush();
    expect(both()).toEqual(['Before: Front photo, Sep 1, 2025, 22.5% body fat', 'After: Front photo, Dec 1']);
    expect(screen.getByText('22.5% body fat')).toBeTruthy();
    expect(screen.queryByTestId('compare-slider')).toBeNull();
  });

  it('reads a day’s body fat from its last changed measurement', async () => {
    await p.seed([measured('z', TUE, 25)]);
    clock.advance(1000);
    await p.seed([measured('a', TUE, 17)]);
    await p.live.load();
    await show(<CompareScreen />);
    await flush();
    expect(label('After')).toBe('After: Front photo, Dec 1, 17% body fat');
  });

  it('opens the two it’s given, the older one as before', async () => {
    await show(<CompareScreen before="f3" after="f2" />);
    await flush();
    expect(both()).toEqual(['Before: Front photo, Oct 1', 'After: Front photo, Dec 1']);
  });

  it('keeps the order given for two photos of one day', async () => {
    const view = await show(<CompareScreen before="s2" after="b1" />);
    await flush();
    expect(both()).toEqual(['Before: Side photo, Dec 1', 'After: Back photo, Dec 1']);
    await view.unmount();
    await show(<CompareScreen before="b1" after="s2" />);
    await flush();
    expect(both()).toEqual(['Before: Back photo, Dec 1', 'After: Side photo, Dec 1']);
  });

  it('changes the side that was tapped, and follows a photo to the other side', async () => {
    await show(<CompareScreen />);
    await flush();
    // "After" is chosen first; the other side’s photo isn’t offered.
    expect(side('After').props.accessibilityState).toEqual({ selected: true });
    expect(thumbs()).toEqual([
      'Front photo, Dec 1',
      'Front photo, Oct 1',
      'Side photo, Dec 1',
      'Back photo, Dec 1',
      'Side photo, Oct 1',
    ]);
    await fireEvent.press(side('Before'));
    expect(side('Before').props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(button('Front photo, Oct 1'));
    expect(both()).toEqual(['Before: Front photo, Oct 1', 'After: Front photo, Dec 1']);
    // An "after" older than "before" becomes the before, and stays the one being changed.
    await fireEvent.press(side('After'));
    await fireEvent.press(button('Front photo, Sep 1, 2025'));
    expect(both()).toEqual(['Before: Front photo, Sep 1, 2025', 'After: Front photo, Oct 1']);
    expect(side('Before').props.accessibilityState).toEqual({ selected: true });
  });

  it('switches pose from the menu, leaving out poses without two photos', async () => {
    await show(<CompareScreen />);
    await flush();
    expect(screen.getByRole('menuitem', { name: 'Front' }).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole('menuitem', { name: 'Back' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Other' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Side' }));
    expect(both()).toEqual(['Before: Side photo, Oct 1', 'After: Side photo, Dec 1']);
  });

  it('keeps the slider, with a row of photos for each side', async () => {
    await show(<CompareScreen />);
    await flush();
    await fireEvent.press(screen.getByRole('tab', { name: 'Slider' }));
    const slider = () => screen.getByTestId('compare-slider').props.accessibilityLabel as string;
    expect(slider()).toBe('Before Sep 1, 2025, after Dec 1');
    expect(screen.getByText('Before · Front, Sep 1, 2025')).toBeTruthy();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Front photo, Oct 1' })[1]!);
    expect(slider()).toBe('Before Sep 1, 2025, after Oct 1');
  });

  it('asks for another when one is deleted on another phone, and takes it', async () => {
    await show(<CompareScreen />);
    await flush();
    await deletedElsewhere('f1');
    expect(both()).toEqual(['Before: This photo was deleted', 'After: Front photo, Dec 1']);
    // The missing side is the one to change, whichever was chosen before.
    expect(side('Before').props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByRole('tab', { name: 'Slider' }));
    expect(screen.queryByTestId('compare-slider')).toBeNull();
    expect(screen.getByText('One of these photos was deleted. Choose another below.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: 'Side by Side' }));
    await fireEvent.press(button('Front photo, Oct 1'));
    expect(both()).toEqual(['Before: Front photo, Oct 1', 'After: Front photo, Dec 1']);
  });

  it('falls back to another pair when both are gone, and explains when there’s none', async () => {
    await show(<CompareScreen before="gone1" after="gone2" />);
    await flush();
    expect(both()).toEqual(['Before: Front photo, Sep 1, 2025', 'After: Front photo, Dec 1']);
    await deletedElsewhere('f1', 'f2', 'f3', 's1');
    expect(screen.getByText(/two photos of the same pose/)).toBeTruthy();
  });

  it('pairs a single photo with the oldest of its pose', async () => {
    await show(<CompareScreen before="f2" />);
    await flush();
    expect(both()).toEqual(['Before: Front photo, Sep 1, 2025', 'After: Front photo, Oct 1']);
  });

  it('says why a photo isn’t there (offline) and tries again', async () => {
    const img = jpeg({ seed: 20 });
    const sha = sha256Sync(img);
    mockServer.stored.set(sha, { bytes: img, type: 'image/jpeg' });
    mockServer.offline = true;
    await seedPhotos([photoRow('far', '2025-01-01', 'front', sha)]);
    await p.live.load();
    await show(<CompareScreen />);
    await flush();
    expect(label('Before')).toMatch(/^Before: Front photo, Jan 1, 2025, .*Check the connection/);
    mockServer.offline = false;
    await fireEvent.press(button('Try Again'));
    await flush();
    expect(label('Before')).toBe('Before: Front photo, Jan 1, 2025');
    expect(screen.queryByText('Try Again')).toBeNull();
  });

  it('gives photos of different shapes the same frame, each shown whole', async () => {
    await seedPhotos([
      { ...photoRow('wide', '2025-01-01', 'front', await image(21)), width: 2000, height: 1000 },
    ]);
    await p.live.load();
    await show(<CompareScreen />);
    await flush();
    const frames = screen.getAllByTestId('compare-frame').map((f) => StyleSheet.flatten(f.props.style));
    expect(frames[0]!.minHeight).toBe(frames[1]!.minHeight);
    expect(screen.getAllByTestId('compare-image').map((i) => i.props.resizeMode)).toEqual([
      'contain',
      'contain',
    ]);
  });

  it('puts the two under each other at the largest text sizes', async () => {
    const direction = () =>
      StyleSheet.flatten(screen.getByTestId('compare-sides').props.style).flexDirection as string;
    const view = await show(<CompareScreen />);
    await flush();
    expect(direction()).toBe('row');
    await view.unmount();
    Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 3 } });
    await show(<CompareScreen />);
    await flush();
    expect(direction()).toBe('column');
  });
});

describe('the photo files and queue over time', () => {
  it('forgets the file of a photo deleted on another device once sync applies it', async () => {
    const img = jpeg({ seed: 11 });
    const sha = sha256Sync(img);
    await files.write(sha, img);
    await seedPhotos([photoRow('ph', TUE, 'front', sha)]);
    await p.live.load();
    await show(<PhotosSectionProbe />);
    await flush();
    expect(files.map.has(sha)).toBe(true);

    await p.seed([{ table: 'fit_progress_photos', op: 'delete', id: 'ph' }]);
    await act(async () => {
      await p.live.load();
    });
    await flush();
    expect(files.map.has(sha)).toBe(false);
  });

  it('holds another account’s queued image until the local data is this account’s', async () => {
    const img = jpeg({ seed: 12 });
    const sha = sha256Sync(img);
    await files.write(sha, img);
    await p.store.reset();
    await p.store.write(
      [{ table: 'fit_progress_photos', op: 'upsert', row: { ...photoRow('ph', TUE, 'front', sha) } }],
      {
        accountId: 'user-2',
      },
    );
    await p.kv.set(UPLOADS_KEY, {
      items: [{ sha256: sha, content_type: 'image/jpeg', attempts: 0, next_at: 0, error: null }],
      paused: false,
    });
    await p.live.load();
    await show(<PhotosSectionProbe />);
    await flush();
    expect(mockServer.calls).toEqual([]);
    // The image and its queue entry stay for the other account.
    expect(files.map.has(sha)).toBe(true);
    expect(await p.kv.get(UPLOADS_KEY)).toMatchObject({ items: [{ sha256: sha }] });
  });
});

describe('upload problems', () => {
  it('notes paused uploads (photos off on the server) and tries again on request', async () => {
    const img = jpeg({ seed: 9 });
    const sha = sha256Sync(img);
    await files.write(sha, img);
    await seedPhotos([photoRow('ph', TUE, 'front', sha)]);
    await p.kv.set(UPLOADS_KEY, {
      items: [{ sha256: sha, content_type: 'image/jpeg', attempts: 0, next_at: 0, error: null }],
      paused: false,
    });
    await p.live.load();
    mockServer.disabled = true;
    await show(<PhotosScreen />);
    await flush();
    expect(
      screen.getByText(/Photo uploads are paused: this server has progress photos switched off/),
    ).toBeTruthy();

    mockServer.disabled = false;
    await fireEvent.press(screen.getByText('Try Again'));
    await flush();
    expect(mockServer.stored.has(sha)).toBe(true);
    expect(screen.queryByText(/paused/)).toBeNull();
  });

  it('shows a permanent failure and lets it be dismissed', async () => {
    const img = jpeg({ seed: 10 });
    const sha = sha256Sync(img);
    await files.write(sha, img);
    await seedPhotos([photoRow('ph', TUE, 'front', sha)]);
    await p.live.load();
    mockServer.next.push({ status: 422, code: 'photo_metadata' });
    await p.kv.set(UPLOADS_KEY, {
      items: [{ sha256: sha, content_type: 'image/jpeg', attempts: 0, next_at: 0, error: null }],
      paused: false,
    });
    await show(<PhotosScreen />);
    await flush();
    expect(screen.getByText(/Couldn’t upload a photo. The server found metadata/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Dismiss'));
    await flush();
    expect(screen.queryByText(/Couldn’t upload/)).toBeNull();
  });
});
