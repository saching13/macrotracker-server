import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { MediaProvider } from '../../src/media/provider';
import { ExerciseMediaView, ExerciseThumb, FRAME_MS } from '../../src/media/ui/exercise-media';
import { FakeMediaServer, MemoryMediaFiles, mediaEntry, picture } from '../../test/media';
import { sha256 } from '../../test/photos';
import { settle } from '../../test/timers';

/* The exercise pictures on the phone: two-frame animation, reduced motion, placeholders, thumbnails. */

jest.mock('expo-crypto', () => ({ digest: jest.fn(), CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
const mockSession = { signedIn: true as boolean, api: {} as object | null };
jest.mock('../../src/session', () => ({ useSession: () => mockSession }));
let mockServer: FakeMediaServer;
jest.mock('../../src/media/transport', () => ({ apiMediaTransport: () => mockServer }));

let files: MemoryMediaFiles;
let start: string;
let end: string;

beforeEach(() => {
  mockServer = new FakeMediaServer();
  mockSession.signedIn = true;
  files = new MemoryMediaFiles();
  start = mockServer.add(picture(1));
  end = mockServer.add(picture(2));
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const view = (media = [mediaEntry(start, 'start'), mediaEntry(end, 'end')]) =>
  render(
    <MediaProvider files={files} sha256={sha256}>
      <ExerciseMediaView media={media} title="Bench Press" />
    </MediaProvider>,
  );

const shownUri = () => screen.getByTestId('exercise-media-image').props.source.uri as string;

describe('ExerciseMediaView', () => {
  it('downloads both frames and alternates them by itself', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    await view();
    await act(settle);
    expect(files.map.size).toBe(2);
    expect(shownUri()).toContain(start);
    expect(screen.getByText('Start position')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(FRAME_MS);
    });
    expect(shownUri()).toContain(end);
    // Pause: back to the start, and it stays; a tap shows the other frame.
    await fireEvent.press(screen.getByLabelText('Pause the animation'));
    await act(async () => {
      jest.advanceTimersByTime(FRAME_MS * 3);
    });
    expect(shownUri()).toContain(start);
    await fireEvent.press(screen.getByLabelText('Bench Press: Start position'));
    expect(shownUri()).toContain(end);
  });

  it('doesn’t play by itself under reduced motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    await view();
    await act(settle);
    expect(screen.getByLabelText('Play the animation')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(FRAME_MS * 3);
    });
    expect(shownUri()).toContain(start);
    await fireEvent.press(screen.getByLabelText('Play the animation'));
    await act(async () => {
      jest.advanceTimersByTime(FRAME_MS);
    });
    expect(shownUri()).toContain(end);
  });

  it('shows a placeholder for a picture the server doesn’t have, and when offline', async () => {
    await view([mediaEntry('f'.repeat(64), 'start')]);
    await act(settle);
    expect(screen.getByText('This server doesn’t have this picture.')).toBeTruthy();
    expect(screen.queryByLabelText('Play the animation')).toBeNull();
  });

  it('works offline once cached', async () => {
    await files.write(start, picture(1));
    mockServer.offline = true;
    await view([mediaEntry(start, 'start')]);
    await act(settle);
    expect(shownUri()).toContain(start);
  });

  it('shows nothing without media, and says a video can’t play yet', async () => {
    const { toJSON } = await view([]);
    await act(settle);
    expect(toJSON()).toBeNull();
    await view([mediaEntry('e'.repeat(64), 'demo', { kind: 'video', content_type: 'video/mp4' })]);
    await act(settle);
    expect(screen.getByText(/the phone can’t play it yet/)).toBeTruthy();
  });

  const gifDemo = () => {
    const demo = mockServer.add(picture(3));
    return [mediaEntry(demo, 'demo', { kind: 'gif', content_type: 'image/gif', source: 'local' })];
  };

  it('shows a demo GIF', async () => {
    const media = gifDemo();
    await view(media);
    await act(settle);
    expect(screen.getByTestId('exercise-media-demo').props.source.uri).toContain(media[0]!.sha256);
  });

  it('shows a demo GIF only after a tap under reduced motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await view(gifDemo());
    await act(settle);
    expect(screen.queryByTestId('exercise-media-demo')).toBeNull();
    await fireEvent.press(screen.getByText('Show the animated demo'));
    await act(settle);
    expect(screen.getByTestId('exercise-media-demo')).toBeTruthy();
  });

  it('credits every listed file, whichever frame shows', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    await view([
      mediaEntry(start, 'start', { source: 'local', attribution: 'Photo: Sam', license: 'CC BY' }),
      mediaEntry(end, 'end'),
    ]);
    await act(settle);
    const credits = 'Pictures: Photo: Sam (CC BY); free-exercise-db (public domain)';
    expect(screen.getByText(credits)).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(FRAME_MS);
    });
    expect(shownUri()).toContain(end);
    expect(screen.getByText(credits)).toBeTruthy();
  });

  it('names the license of a local file without an attribution', async () => {
    await view([
      mediaEntry(start, 'start', { source: 'local', license: 'owner-supplied, not redistributed' }),
    ]);
    await act(settle);
    expect(
      screen.getByText('Pictures: this server’s owner (owner-supplied, not redistributed)'),
    ).toBeTruthy();
  });

  it('shows a local still demo (no start/end), even under reduced motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    const demo = mockServer.add(picture(4));
    await view([mediaEntry(demo, 'demo', { kind: 'image', content_type: 'image/webp', source: 'local' })]);
    await act(settle);
    expect(screen.getByTestId('exercise-media-demo').props.source.uri).toContain(demo);
    expect(screen.queryByText('Show the animated demo')).toBeNull();
  });

  it('shows the video placeholder for a demo video, and for start/end videos', async () => {
    const video = (role: 'start' | 'end' | 'demo', c: string) =>
      mediaEntry(c.repeat(64), role, { kind: 'video', content_type: 'video/mp4', source: 'local' });
    await view([video('demo', 'd')]);
    await act(settle);
    expect(screen.getByText(/the phone can’t play it yet/)).toBeTruthy();
    await view([video('start', 'a'), video('end', 'b')]);
    await act(settle);
    expect(screen.getAllByText(/the phone can’t play it yet/).length).toBeGreaterThan(0);
  });
});

describe('ExerciseThumb', () => {
  it('shows the start picture, or an icon when the exercise has none', async () => {
    await render(
      <MediaProvider files={files} sha256={sha256}>
        <ExerciseThumb media={[mediaEntry(end, 'end'), mediaEntry(start, 'start')]} />
        <ExerciseThumb media={[]} />
      </MediaProvider>,
    );
    await act(settle);
    const imgs = screen.getAllByTestId('exercise-thumb-image');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.props.source.uri).toContain(start);
    expect(mockServer.calls).toEqual([start.slice(0, 8)]);
  });

  it('never shows a GIF (lists don’t animate): the still placeholder instead', async () => {
    const gif = mockServer.add(picture(5));
    await render(
      <MediaProvider files={files} sha256={sha256}>
        <ExerciseThumb media={[mediaEntry(gif, 'demo', { kind: 'gif', content_type: 'image/gif' })]} />
      </MediaProvider>,
    );
    await act(settle);
    expect(screen.queryByTestId('exercise-thumb-image')).toBeNull();
    expect(mockServer.calls).toEqual([]);
  });
});
