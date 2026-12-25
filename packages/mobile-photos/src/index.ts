/*
 * Progress photos for the mobile apps: the files on the phone, the upload
 * queue and download cache, and the screens' bodies. No routes and nothing
 * about one app here; each app gives the provider its rows and database
 * (`PhotoSource`), and the screens their rows, dates and links.
 *
 * `./core` has the parts without React or native modules; `./tables` the
 * upload queue's table, for an app's database; `./share` draws a shared
 * comparison, and needs react-native-view-shot in the app that imports it.
 */
export * from './core';
export { type PickResult, pickPhoto, resizeForUpload } from './device';
export { shortDate } from './dates';
export { deviceFiles, deviceSha256 } from './files.device';
export {
  type PhotoSource,
  type Photos,
  PhotosProvider,
  type PhotosProviderProps,
  usePhotoImage,
  usePhotos,
  useUploads,
} from './provider';
export { Compare, type CompareDays, type ComparePreset, type CompareProps } from './ui/compare';
export type { Capture } from './ui/compare-picture';
export { CompareSlider, type SlideImage } from './ui/compare-slider';
export { PhotoEditor, type PhotoEditorProps } from './ui/photo-editor';
export { ImagePlaceholder, PhotoThumb } from './ui/photo-image';
export { PhotoViewer, type PhotoViewerProps } from './ui/photo-viewer';
export { PhotosGrid, type PhotosGridProps } from './ui/photos-grid';
export { type Pick, startPhoto } from './ui/start-photo';
