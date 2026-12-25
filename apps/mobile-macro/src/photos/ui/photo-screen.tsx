import { PhotoViewer } from '@macrotracker/mobile-photos';
import { useRouter } from 'expo-router';
import { routes, usePhotoId } from '../../navigation/routes';
import { useToday } from '../../ui/today';
import { usePhotoRows, usePhotoSync } from '../provider';
import { WithPhotos } from './photos-notice';
import { useBodyNumbers } from './use-body-numbers';

/** One photo, with the weight trend and waist of its day. */
export function PhotoScreen() {
  const id = usePhotoId();
  const router = useRouter();
  const { served } = usePhotoSync();
  const rows = usePhotoRows();
  const today = useToday();
  const { caption } = useBodyNumbers();
  return (
    <WithPhotos>
      <PhotoViewer
        id={id}
        rows={rows}
        today={today}
        caption={caption}
        onlyHere={!served}
        onEdit={(photo) => router.navigate(routes.editPhoto(photo))}
        onCompare={(before, after) => router.navigate(routes.compare(before, after))}
        onDeleted={() => (router.canGoBack() ? router.back() : router.replace('/photos'))}
      />
    </WithPhotos>
  );
}
