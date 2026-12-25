import {
  type Capture,
  Compare,
  type CompareDays,
  type CompareProps,
  PhotoEditor,
  type PhotoRow,
  PhotoViewer,
  PhotosGrid,
  type PhotosGridProps,
  PhotosProvider,
  UPLOADS_KEY,
  datesPair,
} from '@macrotracker/mobile-photos';
import { device_kv } from '@macrotracker/mobile-photos/tables';
import { MemoryFiles, jpeg, sha256, sha256Sync } from '@macrotracker/mobile-photos/test/photos';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert, Pressable, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PlainPhotos, kvDb, photoRow } from '../../test/plain-photos';
import { settle } from '../../test/timers';

/* What an app can add to the photo screens, and Fitness doesn't: the poses offered, a server without photos, Compare's dates and changes. */

jest.mock('expo-router', () => jest.requireActual<object>('../../jest/expo-router-screens'));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
  digest: jest.fn(),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
}));
jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: { JPEG: 'jpeg' } }));
jest.mock('expo-image-picker', () => ({}));

const TODAY = '2026-12-24';
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
let files: MemoryFiles;
let app: PlainPhotos;
beforeEach(async () => {
  files = new MemoryFiles();
  app = new PlainPhotos(await kvDb());
  app.rows = [];
});
afterEach(() => jest.restoreAllMocks());

const here = async (id: string, date: string, pose: PhotoRow['pose'] = 'front') => {
  const img = jpeg({ seed: app.rows!.length + 1 });
  await files.write(sha256Sync(img), img);
  app.rows!.push(photoRow(id, date, pose, sha256Sync(img)));
};
const flush = () => act(async () => void (await settle()));
const show = async (ui: ReactNode) => {
  const view = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <PhotosProvider
        source={app.source()}
        session={{ signedIn: false, api: null, userId: null }}
        files={files}
        sha256={sha256}
        resize={async () => jpeg({ seed: 9 })}
      >
        {ui}
      </PhotosProvider>
    </SafeAreaProvider>,
  );
  await flush();
  return view;
};
const tabs = () =>
  ['All', 'Front', 'Side', 'Back', 'Other'].filter((name) => screen.queryByRole('tab', { name }) !== null);
const hidden = { includeHiddenElements: true };

describe('the grid', () => {
  const grid = (props: Partial<PhotosGridProps> = {}) =>
    show(
      <PhotosGrid
        rows={app.rows}
        today={TODAY}
        onOpen={jest.fn()}
        onAdd={jest.fn()}
        onCompare={jest.fn()}
        {...props}
      />,
    );
  const failed = async () => {
    const [row] = app.rows!;
    app.db
      .insert(device_kv)
      .values({
        key: UPLOADS_KEY,
        value: {
          paused: false,
          items: [
            {
              sha256: row!.blob_sha256,
              content_type: 'image/jpeg',
              attempts: 1,
              next_at: 0,
              error: { code: 'invalid_image', message: 'The server couldn’t read the image.' },
            },
          ],
        },
      })
      .run();
  };

  it('filters by the poses offered, and by others there are photos of', async () => {
    await here('b', TODAY, 'back');
    await grid({ poses: ['front'] });
    expect(tabs()).toEqual(['All', 'Front', 'Back']);
  });

  it('has no filter when there’s one pose', async () => {
    await here('a', TODAY);
    await grid({ poses: ['front'] });
    expect(screen.queryAllByRole('tab')).toEqual([]);
  });

  it('says its status instead of what the uploads do', async () => {
    await here('a', TODAY);
    await failed();
    await grid({ status: 'Photos stay here.' });
    expect(screen.getAllByText('Photos stay here.')).toHaveLength(1);
    expect(screen.queryByText(/upload/i)).toBeNull();
    expect(screen.queryByText('Try Again')).toBeNull();
  });

  it('doesn’t say the server sees them when it has none', async () => {
    await grid({ status: 'Photos stay here.' });
    expect(screen.getByText('No progress photos yet.')).toBeTruthy();
    expect(screen.queryByText(/server/)).toBeNull();
  });

  it('opens Compare without two photos when that shows something too', async () => {
    const onCompare = jest.fn();
    await grid({ onCompare, alwaysCompare: true });
    await fireEvent.press(screen.getByLabelText('Compare'));
    expect(onCompare).toHaveBeenCalledWith(undefined, undefined);
  });

  it('names the photo that wasn’t uploaded and opens it, with no way to dismiss it', async () => {
    await here('a', '2026-12-01');
    await failed();
    const onOpen = jest.fn();
    await grid({ onOpen, keepFailed: true });
    expect(screen.queryByText('Dismiss')).toBeNull();
    expect(screen.getByText('Try Again')).toBeTruthy();
    await fireEvent.press(
      screen.getByRole('button', {
        name: 'Couldn’t Upload: Front photo, Dec 1, The server couldn’t read the image.',
      }),
    );
    expect(onOpen).toHaveBeenCalledWith('a');
  });
});

describe('the viewer', () => {
  it('says a caption, and what deleting means when the photo is nowhere else', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await here('a', '2026-12-01');
    await show(
      <PhotoViewer
        id="a"
        rows={app.rows}
        today={TODAY}
        onEdit={jest.fn()}
        onCompare={jest.fn()}
        onDeleted={jest.fn()}
        caption={(r) => `Trend on ${r.date}`}
        onlyHere
      />,
    );
    expect(screen.getByText('Trend on 2026-12-01')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Photo' }));
    expect(alert.mock.calls[0]![1]).toBe('It’s only on this phone, so you can’t get it back.');
  });
});

describe('the editor', () => {
  const picked = { uri: 'file:///1.jpg', width: 3, height: 4 };
  const editor = (props: object) =>
    show(
      <PhotoEditor
        picked={picked}
        id={null}
        rows={app.rows}
        today={TODAY}
        onClose={jest.fn()}
        useUnsavedChanges={() => (go) => go()}
        {...props}
      />,
    );

  it('offers these poses, starting with the first', async () => {
    await editor({ poses: ['side', 'back'] });
    expect(tabs()).toEqual(['Side', 'Back']);
    await fireEvent.press(screen.getByLabelText('Save'));
    await flush();
    expect(app.rows).toEqual([expect.objectContaining({ pose: 'side' })]);
  });

  it('keeps an earlier photo’s pose among them', async () => {
    await here('o', TODAY, 'other');
    await editor({ picked: null, id: 'o', poses: ['front', 'side'] });
    expect(tabs()).toEqual(['Front', 'Side', 'Other']);
    expect(screen.getByRole('tab', { name: 'Other' }).props.accessibilityState.selected).toBe(true);
  });

  it('takes the app’s own date row, and doesn’t speak of an upload there isn’t', async () => {
    await editor({
      onlyHere: true,
      dateRow: (date: string, onChange: (to: string) => void) => (
        <Pressable accessibilityLabel={`day ${date}`} onPress={() => onChange('2026-12-02')} />
      ),
    });
    expect(screen.queryByLabelText('Date')).toBeNull();
    expect(screen.queryByText(/server/)).toBeNull();
    await fireEvent.press(screen.getByLabelText(`day ${TODAY}`));
    await fireEvent.press(screen.getByLabelText('Save'));
    await flush();
    expect(app.rows).toEqual([expect.objectContaining({ date: '2026-12-02' })]);
  });

  it('adds one photo from two quick taps on Save', async () => {
    await editor({});
    const tap = screen.getByLabelText('Save').props.onClick as (e: object) => void;
    await act(async () => {
      tap({ stopPropagation: () => undefined });
      tap({ stopPropagation: () => undefined });
      await settle();
    });
    expect(app.rows).toHaveLength(1);
  });
});

describe('datesPair', () => {
  const rows = [
    photoRow('a', '2026-09-01'),
    photoRow('b', '2026-11-20'),
    photoRow('c', '2026-12-20'),
    photoRow('s', '2026-11-24', 'side'),
  ];
  const at = (before: string, after: string, pose: PhotoRow['pose'] = 'front') => {
    const pair = datesPair(rows, pose, { before, after });
    return pair && [pair.before.id, pair.after.id];
  };
  it('is the photos of the pose nearest to each date, always two, the earlier first', () => {
    expect(at('2026-11-01', TODAY)).toEqual(['b', 'c']);
    expect(at('2026-09-10', '2026-11-30')).toEqual(['a', 'b']);
    expect(at('2026-12-20', '2026-12-20')).toEqual(['b', 'c']);
    expect(at('2020-01-01', '2020-02-01')).toEqual(['a', 'b']);
  });
  it('is null for a pose without two', () => {
    expect(at('2026-11-01', TODAY, 'side')).toBeNull();
  });
});

describe('Compare', () => {
  const PRESETS = [
    { label: 'Last Week', from: '2026-12-17' },
    { label: 'Last Month', from: '2026-11-24', initial: true },
  ];
  const seen = (d: CompareDays, photos: boolean) => (
    <Text>{`changes ${d.before} ${d.after}${photos ? '' : ' no photos'}`}</Text>
  );
  const compare = (props: Partial<CompareProps>) =>
    show(<Compare rows={app.rows} today={TODAY} changes={seen} {...(props as object)} />);
  const item = (name: string) => screen.getByRole('menuitem', { name });

  it('has the changes between the days of the photos shown', async () => {
    await here('a', '2026-09-20');
    await here('b', '2026-11-20');
    await here('c', TODAY);
    await compare({ presets: PRESETS });
    expect(screen.getByText('changes 2026-09-20 2026-12-24')).toBeTruthy();
    await fireEvent.press(item('Last Month'));
    expect(screen.getByText('changes 2026-11-20 2026-12-24')).toBeTruthy();
  });

  it('without two photos, has the changes for a preset’s days up to today', async () => {
    await here('a', TODAY);
    await compare({ presets: PRESETS });
    expect(screen.getByText(/takes two photos/)).toBeTruthy();
    expect(screen.getByLabelText('Compare With: Last Month')).toBeTruthy();
    expect(screen.getByText('changes 2026-11-24 2026-12-24 no photos')).toBeTruthy();
    await fireEvent.press(item('Last Week'));
    expect(screen.getByText('changes 2026-12-17 2026-12-24 no photos')).toBeTruthy();
    expect(screen.queryByLabelText('Share')).toBeNull();
  });

  it('Choose Dates shows the photos nearest to the dates; canceled, nothing changes', async () => {
    await here('a', '2026-09-20');
    await here('b', '2026-11-20');
    await here('c', TODAY);
    const chooseDates = jest
      .fn<Promise<CompareDays | null>, [CompareDays]>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ before: '2026-09-01', after: '2026-11-30' });
    await compare({ presets: PRESETS, chooseDates });
    await fireEvent.press(item('Choose Dates…'));
    await flush();
    expect(chooseDates).toHaveBeenCalledWith({ before: '2026-09-20', after: TODAY });
    expect(screen.getByText('changes 2026-09-20 2026-12-24')).toBeTruthy();
    await fireEvent.press(item('Choose Dates…'));
    await flush();
    expect(screen.getByText('changes 2026-09-20 2026-11-20')).toBeTruthy();
  });

  it('Choose Dates without photos has the changes for just those dates', async () => {
    const chooseDates = async () => ({ before: '2026-10-01', after: '2026-10-31' });
    await compare({ presets: PRESETS, chooseDates });
    await fireEvent.press(item('Choose Dates…'));
    await flush();
    expect(screen.getByText('changes 2026-10-01 2026-10-31 no photos')).toBeTruthy();
    expect(screen.getByLabelText('Compare With: Oct 1 – Oct 31')).toBeTruthy();
  });

  it('draws the app’s lines under the two photos of a shared picture', async () => {
    await here('a', '2026-09-20');
    await here('c', TODAY);
    const lines = jest.fn(() => ['Waist −3.0 cm']);
    const capture: Capture = async () => {
      const picture = within(screen.getByTestId('compare-picture', hidden));
      expect(picture.getByText('Waist −3.0 cm', hidden)).toBeTruthy();
      return 'file:///tmp/1.jpg';
    };
    const onShare = jest.fn();
    await compare({ onShare, capture, pictureLines: lines });
    await fireEvent.press(screen.getByLabelText('Share'));
    for (const i of screen.getAllByTestId('picture-image', hidden)) await fireEvent(i, 'load');
    await flush();
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(lines).toHaveBeenLastCalledWith({ before: '2026-09-20', after: TODAY });
  });

  it('deletes a picture that’s ready only once the screen is closed', async () => {
    await here('a', '2026-09-20');
    await here('c', TODAY);
    const [onShare, release] = [jest.fn(), jest.fn()];
    let done: (uri: string) => void = () => undefined;
    const view = await show(
      <Compare
        rows={app.rows}
        today={TODAY}
        onShare={onShare}
        release={release}
        capture={() => new Promise<string>((r) => (done = r))}
      />,
    );
    await fireEvent.press(screen.getByLabelText('Share'));
    for (const i of screen.getAllByTestId('picture-image', hidden)) await fireEvent(i, 'load');
    await view.unmount();
    done('file:///tmp/1.jpg');
    await flush();
    expect(onShare).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledWith('file:///tmp/1.jpg');
  });
});
