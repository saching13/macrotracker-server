import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { Alert, Text } from 'react-native';
import CompareRoute from '../../app/(tabs)/(workout,history,exercises,progress)/photos/compare';
import PhotoAddRoute from '../../app/photos/add';

/*
 * The photo routes in the real navigator: closing the form asks before a new
 * photo or an edit is lost, and a link may open them before anything is loaded.
 */

const mockHeader: Record<string, () => void> = {};
jest.mock('@macrotracker/native-ui', () => ({
  ...jest.requireActual<object>('@macrotracker/native-ui'),
  HeaderActions: ({ actions }: { actions: { label: string; onPress: () => void }[] }) => {
    for (const a of actions) mockHeader[a.label] = a.onPress;
    return null;
  },
}));
let mockSnap: unknown = null;
jest.mock('../../src/workout/provider', () => ({
  useLiveWorkout: () => ({ live: null, snap: mockSnap }),
}));
const mockPhotos = { edit: jest.fn(async () => undefined), add: jest.fn(async () => undefined) };
jest.mock('@macrotracker/mobile-photos/provider', () => ({
  usePhotos: () => mockPhotos,
  usePhotoImage: () => ({ kind: 'loading' }),
}));

let alert: jest.SpyInstance;
beforeEach(async () => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const row = { id: 'ph', date: '2026-12-01', pose: 'front', note: null, blob_sha256: 'x' };
  mockSnap = { loaded: true, photos: [row] };
});
afterEach(() => jest.restoreAllMocks());

const open = async (url: string) => {
  await renderRouter(
    { index: () => <Text>Under it</Text>, 'photos/add': PhotoAddRoute, 'photos/compare': CompareRoute },
    { initialUrl: '/' },
  );
  await act(async () => router.push(url as '/photos/add'));
};

it('asks before a new photo is lost, and not once it’s saved', async () => {
  await open('/photos/add?uri=file:///1.jpg&width=3&height=4');
  await act(async () => mockHeader.Cancel!());
  expect(alert).toHaveBeenCalledTimes(1);
  expect(screen).toHavePathname('/photos/add');
  await act(async () => mockHeader.Save!());
  expect(mockPhotos.add).toHaveBeenCalledWith(
    { uri: 'file:///1.jpg', width: 3, height: 4 },
    expect.objectContaining({ pose: 'front' }),
  );
  expect(alert).toHaveBeenCalledTimes(1);
  expect(screen).toHavePathname('/');
});

it('asks before an edit is lost, and closes at once with none', async () => {
  await open('/photos/add?id=ph');
  await fireEvent.changeText(screen.getByLabelText('Note'), 'cut');
  await act(async () => router.back());
  expect(alert).toHaveBeenCalledTimes(1);
  expect(screen).toHavePathname('/photos/add');
  await fireEvent.changeText(screen.getByLabelText('Note'), '');
  await act(async () => mockHeader.Cancel!());
  expect(screen).toHavePathname('/');
});

it.each(['/photos/add?id=ph', '/photos/compare', '/photos/compare?before=a&after=b'])(
  '%s waits for the photos to load',
  async (url) => {
    mockSnap = null;
    await open(url);
    expect(screen.getByLabelText('Loading')).toBeTruthy();
  },
);
