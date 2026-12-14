import { PhotoFormatError, stripPhotoMetadata } from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import type { ProgressPhotoRow } from '../workout/types';
import type { PhotoFiles, Sha256 } from './files';
import { type PhotoInput, checkInput, photoRow } from './photos';

/*
 * Adding a progress photo, in this order:
 *
 * 1. resize: re-encode as JPEG with the long edge at most 2048 px (on the
 *    phone; the server never resizes or re-encodes);
 * 2. strip: `stripPhotoMetadata`, the same code the server checks with, so
 *    no EXIF (GPS included) or other metadata survives the re-encode;
 * 3. hash: the sha256 of exactly those bytes;
 * 4. store: the bytes in a local file named by the hash;
 * 5. row: the `fit_progress_photos` row, through the store (it syncs);
 * 6. queue: the image for upload.
 *
 * Nothing here logs the bytes.
 */

export interface PipelineDeps {
  /** Re-encodes the picked image (JPEG, long edge ≤ 2048) and returns its bytes. */
  resize: (uri: string) => Promise<Uint8Array>;
  sha256: Sha256;
  files: PhotoFiles;
  write: (writes: LocalWrite[]) => Promise<void>;
  enqueue: (sha256: string, contentType: ProgressPhotoRow['content_type']) => Promise<void>;
  uuid: () => string;
}

export interface Picked {
  /** The picked or captured image (a local URI from the picker). */
  uri: string;
  width: number;
  height: number;
}

export async function addPhoto(
  deps: PipelineDeps,
  picked: Picked,
  input: PhotoInput,
): Promise<ProgressPhotoRow> {
  checkInput(input);
  const encoded = await deps.resize(picked.uri);
  let clean;
  try {
    clean = stripPhotoMetadata(encoded);
  } catch (e) {
    if (e instanceof PhotoFormatError)
      throw new Error('Couldn’t read that image. Try another one.', { cause: e });
    throw e;
  }
  const sha256 = await deps.sha256(clean.bytes);
  const isNew = !deps.files.has(sha256);
  if (isNew) await deps.files.write(sha256, clean.bytes);
  let row: ProgressPhotoRow;
  try {
    row = photoRow(deps.uuid(), input, {
      sha256,
      width: clean.width,
      height: clean.height,
      content_type: clean.content_type,
    });
    await deps.write([{ table: 'fit_progress_photos', op: 'upsert', row: { ...row } }]);
  } catch (e) {
    // No row names the file: don't keep it.
    if (isNew) deps.files.remove(sha256);
    throw e;
  }
  await deps.enqueue(sha256, clean.content_type);
  return row;
}
