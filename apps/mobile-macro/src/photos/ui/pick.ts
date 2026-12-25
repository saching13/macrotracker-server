import { type Pick, pickPhoto } from '@macrotracker/mobile-photos';
import { confirm } from '@macrotracker/native-ui';
import { Linking } from 'react-native';

/** The camera or the photo library. Without access it says so, and offers to open Settings. */
export const pick: Pick = async (from) => {
  const result = await pickPhoto(from);
  if (result.kind !== 'denied') return result;
  const camera = from === 'camera';
  const go = await confirm({
    title: camera ? 'No Access to the Camera' : 'No Access to Your Photos',
    message: camera
      ? 'Allow the camera for MacroTracker in Settings to take progress photos.'
      : 'Allow photos for MacroTracker in Settings to choose progress photos.',
    action: 'Open Settings',
  });
  if (go) await Linking.openSettings();
  return { kind: 'canceled' };
};
