import { releasePicture } from '@macrotracker/mobile-photos/share';
import { notify } from '@macrotracker/native-ui';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { Platform } from 'react-native';

/** Android's share sheet closes before the app chosen has read the file. */
const ANDROID_READS_FOR = 60_000;

/** Opens the system's share sheet on a picture, and deletes the picture afterwards, whatever happened. */
export async function sharePicture(uri: string): Promise<void> {
  let handedOver = false;
  try {
    if (!(await isAvailableAsync())) {
      notify('Sharing Isn’t Available on This Phone');
      return;
    }
    await shareAsync(uri, { mimeType: 'image/jpeg', UTI: 'public.jpeg' });
    handedOver = true;
  } catch {
    // The error may name the file: it isn't shown.
    notify('Couldn’t Share the Picture');
  } finally {
    if (handedOver && Platform.OS === 'android') setTimeout(() => releasePicture(uri), ANDROID_READS_FOR);
    else releasePicture(uri);
  }
}
