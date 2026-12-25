import { captureRef, releaseCapture } from 'react-native-view-shot';
import type { Capture } from './ui/compare-picture';

/*
 * Drawing a comparison as a file, with react-native-view-shot. Apart from the
 * rest, because only an app that shares has that native module.
 */

/** `capture` for `Compare`: a JPEG in the app's temporary files, without metadata. */
export const capturePicture: Capture = async (view) => {
  const path = await captureRef(view, { format: 'jpg', quality: 0.9, result: 'tmpfile' });
  // iOS gives a plain path.
  return path.startsWith('file://') ? path : `file://${path}`;
};

/** Deletes a picture once it's been shared. */
export const releasePicture = (uri: string): void => releaseCapture(uri.replace(/^file:\/\//, ''));
