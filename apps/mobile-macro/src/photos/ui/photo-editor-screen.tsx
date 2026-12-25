import { PhotoEditor } from '@macrotracker/mobile-photos';
import { Stack, useRouter } from 'expo-router';
import { usePhotoPoses } from '../../data/hooks';
import { Closable } from '../../log/notes';
import { usePhotoEdit } from '../../navigation/routes';
import { useUnsavedChanges } from '../../navigation/unsaved';
import { useToday } from '../../ui/today';
import { usePhotoRows, usePhotoSync } from '../provider';
import { DateRow } from '../../ui/date-row';
import { usePhotosProblem, WithPhotos } from './photos-notice';

/** A new photo’s day, pose and note, or an earlier one’s. */
export function PhotoEditorScreen() {
  const { picked, id } = usePhotoEdit();
  const router = useRouter();
  const { served } = usePhotoSync();
  const rows = usePhotoRows();
  const poses = usePhotoPoses();
  const today = useToday();
  const problem = usePhotosProblem();
  return (
    <>
      <Stack.Screen options={{ title: id ? 'Edit Photo' : 'New Photo' }} />
      {problem ? (
        <Closable>
          <WithPhotos>{null}</WithPhotos>
        </Closable>
      ) : (
        <PhotoEditor
          picked={picked}
          id={id}
          rows={rows}
          today={today}
          poses={poses}
          onlyHere={!served}
          dateRow={(date, onChange) => (
            <DateRow title="Date" testID="photo-date" date={date} today={today} onChange={onChange} />
          )}
          onClose={() => (router.canGoBack() ? router.back() : router.replace('/photos'))}
          useUnsavedChanges={useUnsavedChanges}
        />
      )}
    </>
  );
}
