import {
  type Capture,
  Compare,
  type CompareProps,
  type PhotoRow,
  PhotosProvider,
  presetBefore,
} from '@macrotracker/mobile-photos';
import { MemoryFiles, jpeg, sha256, sha256Sync } from '@macrotracker/mobile-photos/test/photos';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Alert, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PlainPhotos, kvDb, photoRow } from '../../test/plain-photos';
import { settle } from '../../test/timers';

/* Compare's presets and sharing, on plain rows (its other behavior: ../photos/components.test.tsx). */

jest.mock('expo-router', () => jest.requireActual<object>('../../jest/expo-router-screens'));
jest.mock('expo-crypto', () => ({ digest: jest.fn(), CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: { JPEG: 'jpeg' } }));
jest.mock('expo-image-picker', () => ({}));

const TODAY = '2026-12-24';
const PRESETS = [
  { label: 'Last Week', from: '2026-12-17' },
  { label: 'Last Month', from: '2026-11-24' },
  { label: 'Last 3 Months', from: '2026-09-24' },
];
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

/** A photo whose image is on this phone. */
const here = async (id: string, date: string, pose: PhotoRow['pose'] = 'front') => {
  const img = jpeg({ seed: app.rows!.length + 1 });
  await files.write(sha256Sync(img), img);
  app.rows!.push(photoRow(id, date, pose, sha256Sync(img)));
};
const flush = () => act(async () => void (await settle()));
const show = async (props: Partial<CompareProps>) => {
  const view = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <PhotosProvider
        source={app.source()}
        session={{ signedIn: false, api: null, userId: null }}
        files={files}
        sha256={sha256}
      >
        <Compare rows={app.rows} today={TODAY} {...(props as object)} />
      </PhotosProvider>
    </SafeAreaProvider>,
  );
  await flush();
  return view;
};
const label = (which: 'Before' | 'After') =>
  screen.getByLabelText(new RegExp(`^${which}: `)).props.accessibilityLabel as string;
const both = () => [label('Before'), label('After')];
const preset = (name: string) => screen.getByRole('menuitem', { name });

describe('presetBefore', () => {
  const rows = [
    photoRow('a', '2026-09-01'),
    photoRow('b', '2026-11-20'),
    photoRow('c', '2026-11-28'),
    photoRow('d', '2026-12-20'),
    photoRow('s', '2026-11-24', 'side'),
  ];
  const at = (after: string, from: string, all = rows) =>
    presetBefore(
      all,
      all.find((r) => r.id === after)!,
      from,
    )?.id ?? null;

  it('is the photo of the same pose nearest to the date', () => {
    expect(at('d', '2026-11-22')).toBe('b');
    expect(at('d', '2026-11-27')).toBe('c');
    expect(at('d', '2020-01-01')).toBe('a');
  });
  it('is the earlier of two as near', () => {
    expect(at('d', '2026-11-24')).toBe('b');
  });
  it('is never the "after" photo, nor a later one', () => {
    expect(at('d', '2026-12-20')).toBe('c');
    expect(at('b', '2026-12-20')).toBe('a');
    expect(at('a', '2026-11-24')).toBeNull();
    expect(at('s', '2026-11-24')).toBeNull();
  });
  it('can be another photo of the same day', () => {
    expect(at('d', '2026-12-20', [...rows, photoRow('e', '2026-12-20')])).toBe('e');
  });
});

describe('presets', () => {
  beforeEach(async () => {
    await here('a', '2026-09-20');
    await here('b', '2026-11-20');
    await here('c', '2026-12-15');
    await here('d', TODAY);
    await here('s', '2026-11-24', 'side');
  });

  it('are not there unless given, nor is Share', async () => {
    await show({});
    expect(both()).toEqual(['Before: Front photo, Sep 20', 'After: Front photo, Dec 24']);
    expect(screen.queryByRole('menuitem', { name: 'Last Month' })).toBeNull();
    expect(screen.queryByLabelText('Share')).toBeNull();
  });

  it('change the "before" photo and keep the "after" one', async () => {
    await show({ presets: PRESETS });
    await fireEvent.press(preset('Last Month'));
    expect(both()).toEqual(['Before: Front photo, Nov 20', 'After: Front photo, Dec 24']);
    expect(preset('Last Month').props.accessibilityState.checked).toBe(true);
    expect(screen.getByLabelText('Compare With: Last Month')).toBeTruthy();
    await fireEvent.press(preset('Last Week'));
    expect(both()).toEqual(['Before: Front photo, Dec 15', 'After: Front photo, Dec 24']);
    expect(preset('Last Month').props.accessibilityState.checked).toBe(false);
  });

  it('are left once another photo is chosen', async () => {
    await show({ presets: PRESETS });
    await fireEvent.press(preset('Last Month'));
    await fireEvent.press(screen.getByLabelText(/^Before: /));
    await fireEvent.press(screen.getByRole('button', { name: 'Front photo, Sep 20' }));
    expect(both()).toEqual(['Before: Front photo, Sep 20', 'After: Front photo, Dec 24']);
    expect(preset('Last Month').props.accessibilityState.checked).toBe(false);
  });

  it('go by the pose of the "after" photo', async () => {
    await show({ presets: PRESETS, before: 's', after: 'd' });
    await fireEvent.press(preset('Last Month'));
    expect(both()).toEqual(['Before: Front photo, Nov 20', 'After: Front photo, Dec 24']);
  });

  it('are off when there’s no earlier photo of the pose', async () => {
    await show({ presets: PRESETS, before: 'a', after: 's' });
    expect(preset('Last Month')).toBeDisabled();
  });
});

describe('sharing', () => {
  const URI = 'file:///tmp/picture.jpg';
  /** Both images of the picture being made report that they're drawn. */
  const loaded = async () => {
    for (const i of screen.getAllByTestId('picture-image', { includeHiddenElements: true })) {
      await fireEvent(i, 'load');
    }
    await flush();
  };
  const share = () => screen.getByLabelText('Share');

  it('gives one picture of both photos with their dates', async () => {
    await here('a', '2025-09-20');
    await here('d', TODAY);
    const onShare = jest.fn();
    let drawn: string[] = [];
    const capture = jest.fn<Promise<string>, Parameters<Capture>>(async (view) => {
      expect(view.current).toBeTruthy();
      const picture = screen.getByTestId('compare-picture', { includeHiddenElements: true });
      const inside = within(picture);
      drawn = inside
        .getAllByTestId('picture-image', { includeHiddenElements: true })
        .map((i) => i.props.source.uri as string);
      expect(inside.getByText('Sep 20, 2025', { includeHiddenElements: true })).toBeTruthy();
      const date = inside.getByText('Dec 24, 2026', { includeHiddenElements: true });
      // Whole, or a JPEG gets a black line along its bottom.
      expect(Number.isInteger(StyleSheet.flatten(date.props.style).lineHeight)).toBe(true);
      return URI;
    });
    await show({ onShare, capture });
    expect(screen.queryByTestId('compare-picture', { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(share());
    // Not before both are drawn, and once however often it's pressed.
    expect(capture).not.toHaveBeenCalled();
    expect(share()).toBeDisabled();
    await fireEvent.press(share());
    await loaded();
    expect(drawn).toEqual(app.rows!.map((r) => `file:///photos/${r.blob_sha256}`));
    expect(capture).toHaveBeenCalledTimes(1);
    expect(onShare.mock.calls).toEqual([[URI]]);
    expect(screen.queryByTestId('compare-picture', { includeHiddenElements: true })).toBeNull();
    expect(share()).toBeEnabled();
  });

  it('works from the slider too, out of sight', async () => {
    await here('a', '2025-09-20');
    await here('d', TODAY);
    const onShare = jest.fn();
    await show({ onShare, capture: async () => URI });
    await fireEvent.press(screen.getByRole('tab', { name: 'Slider' }));
    await fireEvent.press(share());
    const picture = screen.getByTestId('compare-picture', { includeHiddenElements: true });
    expect(StyleSheet.flatten(picture.props.style)).toMatchObject({ position: 'absolute' });
    expect(screen.queryByTestId('compare-picture')).toBeNull();
    await loaded();
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('waits until both photos are on the phone', async () => {
    await here('a', '2025-09-20');
    app.rows!.push(photoRow('d', TODAY));
    await show({ onShare: jest.fn(), capture: async () => URI });
    expect(share()).toBeDisabled();
  });

  it('says so when the picture can’t be made, and can be tried again', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await here('a', '2025-09-20');
    await here('d', TODAY);
    const onShare = jest.fn();
    const capture = jest.fn(async () => URI).mockRejectedValueOnce(new Error('/private/photo.jpg'));
    await show({ onShare, capture });
    await fireEvent.press(share());
    await loaded();
    expect(alert.mock.calls.map((c) => c.slice(0, 2))).toEqual([['Couldn’t Make the Picture', undefined]]);
    expect(onShare).not.toHaveBeenCalled();
    await fireEvent.press(share());
    await loaded();
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('shares nothing once the screen is closed', async () => {
    await here('a', '2025-09-20');
    await here('d', TODAY);
    const onShare = jest.fn();
    let done: (uri: string) => void = () => undefined;
    const view = await show({ onShare, capture: () => new Promise<string>((r) => (done = r)) });
    await fireEvent.press(share());
    await loaded();
    await view.unmount();
    done(URI);
    await flush();
    expect(onShare).not.toHaveBeenCalled();
  });
});
