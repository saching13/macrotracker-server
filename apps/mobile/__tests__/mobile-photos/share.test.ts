import { capturePicture, releasePicture } from '@macrotracker/mobile-photos/share';

/* The native capture. Fitness doesn't have the module, so it's a stand-in here. */

const mockCapture = jest.fn(async (..._: unknown[]) => '/tmp/ReactNative/1.jpg');
const mockRelease = jest.fn();
jest.mock(
  'react-native-view-shot',
  () => ({
    captureRef: (...a: unknown[]) => mockCapture(...a),
    releaseCapture: (uri: string) => mockRelease(uri),
  }),
  { virtual: true },
);

it('captures a view as a JPEG file, always as a file:// URI', async () => {
  const view = { current: null };
  expect(await capturePicture(view)).toBe('file:///tmp/ReactNative/1.jpg');
  expect(mockCapture).toHaveBeenCalledWith(
    view,
    expect.objectContaining({ format: 'jpg', result: 'tmpfile' }),
  );
  mockCapture.mockResolvedValueOnce('file:///cache/2.jpg');
  expect(await capturePicture(view)).toBe('file:///cache/2.jpg');
});

it('deletes the file by its path', () => {
  // iOS only knows its captures by path; Android takes either.
  releasePicture('file:///tmp/ReactNative/1.jpg');
  expect(mockRelease).toHaveBeenCalledWith('/tmp/ReactNative/1.jpg');
});
