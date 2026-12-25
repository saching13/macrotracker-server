import { PhotoViewer } from '@macrotracker/mobile-photos';
import { Stack, useRouter } from 'expo-router';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';

/** One photo, with its tags, Compare and Delete. */
export function PhotoViewScreen({ id }: { id: string }) {
  const { snap } = useLiveWorkout();
  const router = useRouter();
  return (
    <>
      <Stack.Screen options={{ title: 'Photo' }} />
      <PhotoViewer
        id={id}
        rows={snap?.loaded ? snap.photos : null}
        today={localDateOf(Date.now())}
        onEdit={(photo) => router.push({ pathname: '/photos/add', params: { id: photo } })}
        onCompare={(before, after) =>
          router.push({ pathname: '/photos/compare', params: { before, after } })
        }
        onDeleted={() => router.back()}
      />
    </>
  );
}
