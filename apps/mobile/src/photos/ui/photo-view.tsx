import { type PhotoPose, PhotoViewer } from '@macrotracker/mobile-photos';
import { Stack, useRouter } from 'expo-router';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';

/** One photo, with its tags, Compare and Delete, and the others (of `pose`) beside it. */
export function PhotoViewScreen({ id, pose }: { id: string; pose?: PhotoPose }) {
  const { snap } = useLiveWorkout();
  const router = useRouter();
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Photo',
          // Swiping to the photo before would go back; a swipe from the edge still does.
          fullScreenGestureEnabled: false,
        }}
      />
      <PhotoViewer
        id={id}
        pose={pose}
        rows={snap?.loaded ? snap.photos : null}
        today={localDateOf(Date.now())}
        onEdit={(photo) => router.push({ pathname: '/photos/add', params: { id: photo } })}
        onCompare={(before, after) => router.push({ pathname: '/photos/compare', params: { before, after } })}
        onDeleted={() => router.back()}
      />
    </>
  );
}
