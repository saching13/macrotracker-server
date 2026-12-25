import { PhotosGrid } from '@macrotracker/mobile-photos';
import { useRouter } from 'expo-router';
import { usePhotoPoses } from '../../data/hooks';
import { routes } from '../../navigation/routes';
import { useToday } from '../../ui/today';
import { usePhotoRows, usePhotoSync } from '../provider';
import { PHOTOS_STAY } from '../words';
import { WithPhotos } from './photos-notice';
import { pick } from './pick';

/** Every progress photo, by day. */
export function PhotosScreen() {
  const router = useRouter();
  const { served } = usePhotoSync();
  const rows = usePhotoRows();
  const poses = usePhotoPoses();
  const today = useToday();
  // `navigate`, not `push`: a double tap opens one.
  return (
    <WithPhotos>
      <PhotosGrid
        rows={rows}
        today={today}
        poses={poses}
        status={served ? undefined : PHOTOS_STAY}
        alwaysCompare
        keepFailed
        pick={pick}
        onOpen={(id, pose) => router.navigate(routes.photo(id, pose))}
        onAdd={(photo) => router.navigate(routes.newPhoto(photo))}
        onCompare={(before, after) => router.navigate(routes.compare(before, after))}
      />
    </WithPhotos>
  );
}
