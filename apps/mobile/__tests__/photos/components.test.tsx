import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MeasuresScreen } from '../../src/measures/ui/measures-screen';
import { photoDays } from '../../src/photos/photos';
import { PhotosProvider } from '../../src/photos/provider';
import { UPLOADS_KEY } from '../../src/photos/uploads';
import { CompareScreen } from '../../src/photos/ui/compare-screen';
import { CompareSlider } from '../../src/photos/ui/compare-slider';
import { PhotoEditScreen } from '../../src/photos/ui/photo-edit';
import { PhotoGrid } from '../../src/photos/ui/photo-grid';
import { PhotoViewScreen } from '../../src/photos/ui/photo-view';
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
  Stack: { Screen: () => null },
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
jest.mock('../../src/photos/transport', () => ({
  ...jest.requireActual<object>('../../src/photos/transport'),
  apiPhotoTransport: () => mockServer,
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const TUE = '2026-12-01';

let p: WorkoutPhone;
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

beforeAll(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(`${TUE}T12:00:00`));
});
afterAll(() => jest.restoreAllMocks());
beforeEach(async () => {
  mockPush.mockClear();
  mockBack.mockClear();
  resize.mockClear();
  p = await workoutPhone(new ManualClock(), { localDate: TUE });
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

describe('PhotoGrid', () => {
  it('shows the photos by date, newest first, and opens one', async () => {
    const rows = [
      photoRow('f1', '2026-11-01', 'front', H('1')),
      photoRow('s1', '2026-11-01', 'side', H('2')),
      photoRow('f2', TUE, 'front', H('3')),
    ];
    const onOpen = jest.fn();
    await show(<PhotoGrid days={photoDays(rows)} today={TUE} onOpen={onOpen} />);
    expect(screen.getByText('Today')).toBeTruthy();
    const thumbs = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string);
    expect(thumbs).toEqual(['Front photo, 2026-12-01', 'Front photo, 2026-11-01', 'Side photo, 2026-11-01']);
    await fireEvent.press(screen.getByLabelText('Side photo, 2026-11-01'));
    expect(onOpen).toHaveBeenCalledWith('s1');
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
    await fireEvent.press(screen.getByLabelText('Pose: Side'));
    await fireEvent.changeText(screen.getByLabelText('Note'), 'week 4');
    await fireEvent.press(screen.getByText('Save'));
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
    await fireEvent.press(screen.getByText('Save'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a date as YYYY-MM-DD');
    expect(resize).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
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
    expect(screen.getByLabelText(`Front photo, ${TUE}`).props.source).toEqual({
      uri: `file:///photos/${sha}`,
    });

    await fireEvent.press(screen.getByText('Delete photo'));
    await fireEvent.press(screen.getAllByText('Delete photo').at(-1)!);
    await flush();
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
    await fireEvent.press(screen.getByText('Compare before and after'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/photos/compare',
      params: { before: 'old', after: 'mid' },
    });
  });
});

describe('the comparison screen', () => {
  it('shows the slider once both images are here, and switches the other side', async () => {
    const a = jpeg({ seed: 5 });
    const b = jpeg({ seed: 6 });
    await files.write(sha256Sync(a), a);
    await files.write(sha256Sync(b), b);
    await seedPhotos([
      photoRow('old', '2026-09-01', 'front', sha256Sync(a)),
      photoRow('new', TUE, 'front', sha256Sync(b)),
      photoRow('side', '2026-10-01', 'side', H('9')),
    ]);
    await p.live.load();
    await show(<CompareScreen before="old" after="new" />);
    await flush();
    expect(screen.getByTestId('compare-slider').props.accessibilityLabel).toBe(
      `Before 2026-09-01, after ${TUE}`,
    );
    expect(screen.getByText('BEFORE · Front, 2026-09-01')).toBeTruthy();
    // The before row lists the same pose first; picking a side photo switches to it.
    await fireEvent.press(screen.getAllByLabelText('Side photo, 2026-10-01')[0]!);
    await flush();
    expect(screen.getByText('BEFORE · Side, 2026-10-01')).toBeTruthy();
  });
});

describe('the comparison screen, picked the other way round', () => {
  it('shows the older photo as before', async () => {
    const imgs = [jpeg({ seed: 7 }), jpeg({ seed: 8 }), jpeg({ seed: 13 })];
    for (const i of imgs) await files.write(sha256Sync(i), i);
    await seedPhotos([
      photoRow('old', '2026-09-01', 'front', sha256Sync(imgs[0]!)),
      photoRow('mid', '2026-10-01', 'front', sha256Sync(imgs[1]!)),
      photoRow('new', TUE, 'front', sha256Sync(imgs[2]!)),
    ]);
    await p.live.load();
    await show(<CompareScreen before="new" after="mid" />);
    await flush();
    expect(screen.getByTestId('compare-slider').props.accessibilityLabel).toBe(
      `Before 2026-10-01, after ${TUE}`,
    );
    expect(screen.getByText('BEFORE · Front, 2026-10-01')).toBeTruthy();
    expect(screen.getByText(`AFTER · Front, ${TUE}`)).toBeTruthy();
    // Picking an "after" older than "before" swaps them.
    await fireEvent.press(screen.getAllByLabelText('Front photo, 2026-09-01')[1]!);
    await flush();
    expect(screen.getByTestId('compare-slider').props.accessibilityLabel).toBe(
      'Before 2026-09-01, after 2026-10-01',
    );
    expect(screen.getByText('BEFORE · Front, 2026-09-01')).toBeTruthy();
    expect(screen.getByText('AFTER · Front, 2026-10-01')).toBeTruthy();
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

describe('Measures → Photos', () => {
  it('shows the photos tab when both modules are on', async () => {
    await seedPhotos([photoRow('ph', TUE, 'front', H('1'))]);
    await p.live.load();
    await show(<MeasuresScreen />);
    await flush();
    expect(screen.getByText('Add measurement')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Show: Photos'));
    expect(screen.getByLabelText(`Front photo, ${TUE}`)).toBeTruthy();
    expect(screen.getByText('Take photo')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Poses: Side'));
    expect(screen.getByText('No photos of that pose yet.')).toBeTruthy();
  });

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
    await show(<MeasuresScreen />);
    await flush();
    await fireEvent.press(screen.getByLabelText('Show: Photos'));
    expect(
      screen.getByText(/Photo uploads are paused: this server has progress photos switched off/),
    ).toBeTruthy();

    mockServer.disabled = false;
    await fireEvent.press(screen.getByText('Try again'));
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
    await show(<MeasuresScreen />);
    await flush();
    await fireEvent.press(screen.getByLabelText('Show: Photos'));
    expect(screen.getByText(/Couldn’t upload a photo. The server found metadata/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Dismiss'));
    await flush();
    expect(screen.queryByText(/Couldn’t upload/)).toBeNull();
  });

  it('shows only photos with the body module off, and nothing about photos with theirs off', async () => {
    await p.seed([
      {
        table: 'fit_settings',
        op: 'upsert',
        row: {
          id: 'me',
          modules: { body: false },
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
      },
    ]);
    await p.live.load();
    const view = await show(<MeasuresScreen />);
    await flush();
    expect(screen.queryByLabelText('Show: Photos')).toBeNull();
    expect(screen.getByText('Take photo')).toBeTruthy();
    view.unmount();

    await p.seed([
      {
        table: 'fit_settings',
        op: 'upsert',
        row: {
          id: 'me',
          modules: { photos: false },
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
      },
    ]);
    await p.live.load();
    await show(<MeasuresScreen />);
    await flush();
    expect(screen.queryByText('Take photo')).toBeNull();
    expect(screen.getByText('Add measurement')).toBeTruthy();
  });
});
