import { File } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { Platform } from 'react-native';
import { outgoing } from './undo';
import { Problem } from './words';

/** Android's share sheet closes before the app chosen has read the file. */
const ANDROID_READS_FOR = 60_000;

/** Opens the system's share sheet on a file made of `bytes`, which goes afterwards, whatever happened. */
export async function shareFile(bytes: Uint8Array, name: string): Promise<void> {
  if (!(await isAvailableAsync())) {
    throw new Problem('Sharing Isn’t Available on This Phone', 'The file can’t be handed to another app.');
  }
  const dir = outgoing();
  const file = new File(dir, name);
  let handedOver = false;
  try {
    if (!dir.exists) dir.create({ intermediates: true });
    file.create();
    await file.write(bytes);
    await shareAsync(
      file.uri,
      name.endsWith('.enc')
        ? { mimeType: 'application/octet-stream', UTI: 'public.data' }
        : { mimeType: 'application/gzip', UTI: 'org.gnu.gnu-zip-archive' },
    );
    handedOver = true;
  } catch {
    // The error may name the file: it isn't shown.
    throw new Problem(
      'The File Couldn’t Be Shared',
      'Check that this phone has some free space, then export again.',
    );
  } finally {
    if (handedOver && Platform.OS === 'android') setTimeout(() => remove(file), ANDROID_READS_FOR);
    else remove(file);
  }
}

function remove(file: File): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // The app's next start deletes it (undo.ts).
  }
}
