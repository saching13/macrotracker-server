import { File } from 'expo-file-system';
import { Unzip, UnzipInflate, unzipSync } from 'fflate';
import { Platform } from 'react-native';

/*
 * Files the person picks. Their names and contents are private: neither is
 * ever in an error or a log.
 */

/** What's wrong with a file, in a sentence for the person. */
export class FileError extends Error {
  override readonly name = 'FileError';
}

const tooLarge = (maxBytes: number) =>
  new FileError(`This file is too large. The limit is ${Math.floor(maxBytes / 1_000_000)} MB.`);

/** The system's file picker. Null on cancel. Refuses over `maxBytes` before reading. */
export async function pickFile({
  maxBytes,
}: {
  maxBytes: number;
}): Promise<{ name: string; bytes: Uint8Array } | null> {
  const picked = await File.pickFileAsync();
  if (picked.canceled) return null;
  const file = picked.result;
  try {
    // Android doesn't always know the size of a file that's in another app or online.
    if ((file.size ?? 0) > maxBytes) throw tooLarge(maxBytes);
    const bytes = await file.bytes();
    if (bytes.length > maxBytes) throw tooLarge(maxBytes);
    return { name: file.name, bytes };
  } catch (e) {
    throw e instanceof FileError ? e : new FileError('The file couldn’t be read. Choose it again.');
  } finally {
    deleteCopy(file);
  }
}

/** iOS hands over a copy, for this app to delete. On Android it's the file itself. */
function deleteCopy(file: File): void {
  if (Platform.OS !== 'ios') return;
  try {
    file.delete();
  } catch {
    // iOS empties its folder for these by itself.
  }
}

/** Little enough that what one step unpacks to, a thousand times as much at most, fits in memory. */
const STEP = 16_384;

/**
 * Text parts of a zip by path; refuses more than `maxBytes` once unpacked, by
 * the sizes in its directory and as it goes.
 */
export function unzipText(
  bytes: Uint8Array,
  { maxBytes, only }: { maxBytes: number; only: (path: string) => boolean },
): Map<string, string> {
  const over = new FileError('This file is too large once it’s unpacked.');
  const texts = new Map<string, string>();
  const wanted = new Set<string>();
  try {
    let listed = 0;
    unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        if (!only(name)) return false;
        wanted.add(name);
        listed += originalSize;
        if (listed > maxBytes) throw over;
        return false; // only its directory is read here
      },
    });

    let unpacked = 0;
    const unzip = new Unzip((file) => {
      if (!wanted.has(file.name)) return;
      const decoder = new TextDecoder();
      let text = '';
      file.ondata = (error, part, final) => {
        if (error) throw error;
        unpacked += part.length;
        if (unpacked > maxBytes) throw over;
        text += decoder.decode(part, { stream: !final });
        if (final) texts.set(file.name, text);
      };
      file.start();
    });
    unzip.register(UnzipInflate);
    for (let at = 0; at < bytes.length; at += STEP) {
      unzip.push(bytes.subarray(at, at + STEP), at + STEP >= bytes.length);
    }
    if (texts.size !== wanted.size) throw new Error('cut short');
  } catch (e) {
    throw e === over
      ? over
      : new FileError('This file is damaged or incomplete. Export it again, then choose the new one.');
  }
  return texts;
}
