import { type Href, useRouter } from 'expo-router';
import { useLiveWorkout } from '../../workout/provider';

/**
 * Where a statistics link to a workout goes: the live session (counted in the
 * statistics, but not in the history) opens the workout screen, any other
 * workout its detail.
 */
export function workoutHref(workoutId: string, liveId: string | null | undefined): Href {
  return workoutId === liveId ? '/workout' : { pathname: '/workouts/[id]', params: { id: workoutId } };
}

/** Opens a workout from a statistics screen (see `workoutHref`). */
export function useOpenWorkout(): (workoutId: string) => void {
  const router = useRouter();
  const { snap } = useLiveWorkout();
  const liveId = snap?.session?.workout.id ?? null;
  return (workoutId) => router.push(workoutHref(workoutId, liveId));
}
