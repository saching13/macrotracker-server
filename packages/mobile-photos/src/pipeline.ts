import { PhotoFormatError, stripPhotoMetadata } from '@macrotracker/shared';
import type { PhotoFiles, Sha256 } from './files';
import { type PhotoInput, checkInput, photoRow } from './photos';
import type { PhotoRow, PhotoWrite } from './types';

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
 * Once the row is written the photo is saved: a failure after that (reading
 * the rows back, queueing the upload) is reported, not thrown, so saving
 * again doesn't make a second row. An image that missed the queue goes up
 * when its photo is next viewed (`PhotoCache.verifyUploaded`).
 *
 * Nothing here logs the bytes.
 */

export interface PipelineDeps {
  /** Re-encodes the picked image (JPEG, long edge ≤ 2048) and returns its bytes. */
  resize: (uri: string) => Promise<Uint8Array>;
  sha256: Sha256;
  files: PhotoFiles;
  write: (writes: PhotoWrite[]) => Promise<void>;
  enqueue: (sha256: string, contentType: PhotoRow['content_type']) => Promise<void>;
  uuid: () => string;
  /**
   * Whether the photo row is stored (asked after `write` threw: it may have
   * written the row and failed reading back). Unknown (absent, or it throws):
   * the row may be there, so the file stays.
   */
  exists?: (id: string) => Promise<boolean>;
  /**
   * Marks the image as being added until the returned release is called (at
   * the end), so pruning doesn't take its file before the row names it.
   */
  hold?: (sha256: string) => () => void;
  /** Called with a short description of a failure after the row was written. */
  onError?: (message: string) => void;
}

export interface Picked {
  /** The picked or captured image (a local URI from the picker). */
  uri: string;
  width: number;
  height: number;
}

export async function addPhoto(deps: PipelineDeps, picked: Picked, input: PhotoInput): Promise<PhotoRow> {
  checkInput(input);
  return addImage(deps, await deps.resize(picked.uri), input);
}

/** `addPhoto` from step 2, for an image that's small enough as it is; `id` for a row that had one. */
export async function addImage(
  deps: Omit<PipelineDeps, 'resize'>,
  image: Uint8Array,
  input: PhotoInput,
  id?: string,
): Promise<PhotoRow> {
  checkInput(input);
  let clean;
  try {
    clean = stripPhotoMetadata(image);
  } catch (e) {
    if (e instanceof PhotoFormatError)
      throw new Error('Couldn’t read that image. Try another one.', { cause: e });
    throw e;
  }
  const sha256 = await deps.sha256(clean.bytes);
  const release = deps.hold?.(sha256);
  try {
    return await store(deps, id ?? deps.uuid(), sha256, clean, input);
  } finally {
    release?.();
  }
}

async function store(
  deps: Omit<PipelineDeps, 'resize'>,
  id: string,
  sha256: string,
  clean: ReturnType<typeof stripPhotoMetadata>,
  input: PhotoInput,
): Promise<PhotoRow> {
  const isNew = !deps.files.has(sha256);
  if (isNew) await deps.files.write(sha256, clean.bytes);
  let row: PhotoRow;
  try {
    row = photoRow(id, input, {
      sha256,
      width: clean.width,
      height: clean.height,
      content_type: clean.content_type,
    });
  } catch (e) {
    if (isNew) deps.files.remove(sha256);
    throw e;
  }
  try {
    await deps.write([{ table: 'fit_progress_photos', op: 'upsert', row: { ...row } }]);
  } catch (e) {
    const stored = await rowStored(deps, row.id);
    if (stored === false) {
      // No row names the file: don't keep it.
      if (isNew) deps.files.remove(sha256);
      throw e;
    }
    if (stored === null) throw e; // maybe written: the file stays (swept later if no row names it)
    deps.onError?.('the photo was saved, but reading it back failed');
  }
  try {
    await deps.enqueue(sha256, clean.content_type);
  } catch {
    deps.onError?.('the photo was saved, but its upload couldn’t be queued');
  }
  return row;
}

/** Whether the row is stored: null when that can't be told. */
async function rowStored(deps: Pick<PipelineDeps, 'exists'>, id: string): Promise<boolean | null> {
  if (!deps.exists) return null;
  try {
    return await deps.exists(id);
  } catch {
    return null;
  }
}
