import { useRouter } from 'expo-router';
import { useCallback } from 'react';

export interface PickRequest {
  title: string;
  /** Exercise ids to list first: backups, when swapping. */
  suggestions?: readonly string[];
  /** Exercise ids to leave out. */
  exclude?: ReadonlySet<string>;
  /** Called once, with the exercise's id, and not at all when it's canceled. */
  onPick: (id: string) => void;
}

// Outside React: a route's params can't hold a function. One picker is open at a time.
let current: PickRequest | null = null;

/** What the open picker is for; null when nothing asked for it (a link, a relaunch). */
export const currentPick = (): PickRequest | null => current;

/** Answers the open request; a second answer does nothing. */
export function finishPick(id: string): void {
  const request = current;
  current = null;
  request?.onPick(id);
}

/** Forgets the request its picker was closed without answering. */
export function dropPick(request: PickRequest | null): void {
  if (current === request) current = null;
}

/** Opens the exercise list as a sheet over the current screen, to pick one. */
export function usePickExercise(): (request: PickRequest) => void {
  const router = useRouter();
  return useCallback(
    (request) => {
      current = request;
      // Not `push`: a double tap would open two.
      router.navigate('/pick-exercise');
    },
    [router],
  );
}
