import { Page } from '@macrotracker/native-ui';
import { usePhotoEdit } from '../../navigation/routes';

/** A new photo’s day, pose and note, or an earlier one’s. Not built yet. */
export function PhotoEditorScreen() {
  usePhotoEdit();
  return <Page>{null}</Page>;
}
