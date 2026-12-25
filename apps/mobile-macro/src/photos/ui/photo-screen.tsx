import { Page } from '@macrotracker/native-ui';
import { usePhotoId } from '../../navigation/routes';

/** One photo. Not built yet. */
export function PhotoScreen() {
  usePhotoId();
  return <Page>{null}</Page>;
}
