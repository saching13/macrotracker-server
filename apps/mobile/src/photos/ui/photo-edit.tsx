import { PhotoEditor, type Picked } from '@macrotracker/mobile-photos';
import { Stack, useRouter } from 'expo-router';
import { useUnsavedChanges } from '../../navigation/unsaved';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';

/** Tagging a new photo (`picked`), or changing an existing one's tags (`id`). */
export function PhotoEditScreen({ picked, id }: { picked: Picked | null; id: string | null }) {
  const { snap } = useLiveWorkout();
  const router = useRouter();
  return (
    <>
      <Stack.Screen options={{ title: id ? 'Edit Photo' : 'New Photo' }} />
      <PhotoEditor
        picked={picked}
        id={id}
        rows={snap?.loaded ? snap.photos : null}
        today={localDateOf(Date.now())}
        onClose={() => router.back()}
        useUnsavedChanges={useUnsavedChanges}
      />
    </>
  );
}
