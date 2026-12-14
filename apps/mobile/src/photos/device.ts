import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import type { Picked } from './pipeline';
import { JPEG_QUALITY, resizeTarget } from './photos';

/*
 * The camera, the photo library and the re-encode: native modules, kept out
 * of the pipeline so Jest runs it without them.
 */

export type PickResult = { kind: 'picked'; photo: Picked } | { kind: 'cancelled' } | { kind: 'denied' };

/** Takes a photo with the camera or picks one from the library. */
export async function pickPhoto(source: 'camera' | 'library'): Promise<PickResult> {
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 1,
    // The re-encode and stripPhotoMetadata drop it anyway; don't ask for it.
    exif: false,
    allowsMultipleSelection: false,
  };
  let result: ImagePicker.ImagePickerResult;
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { kind: 'denied' };
    result = await ImagePicker.launchCameraAsync(options);
  } else {
    // The system picker needs no library permission.
    result = await ImagePicker.launchImageLibraryAsync(options);
  }
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return { kind: 'cancelled' };
  return { kind: 'picked', photo: { uri: asset.uri, width: asset.width, height: asset.height } };
}

/**
 * Re-encodes an image as JPEG (quality 0.85) with its long edge at most
 * 2048 px, and returns the bytes. The size comes from the decoded image (with
 * its orientation applied), not the picker's numbers.
 */
export async function resizeForUpload(uri: string): Promise<Uint8Array> {
  const decoded = await ImageManipulator.manipulate(uri).renderAsync();
  let image = decoded;
  try {
    const target = resizeTarget(decoded.width, decoded.height);
    if (target) image = await ImageManipulator.manipulate(decoded).resize(target).renderAsync();
    const saved = await image.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG });
    const out = new File(saved.uri);
    try {
      return await out.bytes();
    } finally {
      if (out.exists) out.delete();
    }
  } finally {
    if (image !== decoded) image.release();
    decoded.release();
  }
}
