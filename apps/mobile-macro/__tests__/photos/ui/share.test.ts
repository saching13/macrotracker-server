import { Alert, Platform } from 'react-native';
import { sharePicture } from '../../../src/photos/ui/share';

/* What becomes of the shared picture's file. */

let mockCan = true;
jest.mock('expo-sharing', () => ({
  isAvailableAsync: async () => mockCan,
  shareAsync: async () => undefined,
}));
const mockRelease = jest.fn();
jest.mock('react-native-view-shot', () => ({ releaseCapture: (uri: string) => mockRelease(uri) }));

const URI = 'file:///tmp/ReactNative/1.jpg';
beforeEach(() => {
  mockCan = true;
  mockRelease.mockClear();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('on Android it’s kept a minute, for the app chosen to read it', async () => {
  jest.useFakeTimers();
  jest.replaceProperty(Platform, 'OS', 'android');
  await sharePicture(URI);
  expect(mockRelease).not.toHaveBeenCalled();
  jest.advanceTimersByTime(60_000);
  expect(mockRelease.mock.calls).toEqual([['/tmp/ReactNative/1.jpg']]);
});

it('goes when the phone can’t share', async () => {
  mockCan = false;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await sharePicture(URI);
  expect(alert.mock.calls[0]![0]).toBe('Sharing Isn’t Available on This Phone');
  expect(mockRelease).toHaveBeenCalledTimes(1);
});
