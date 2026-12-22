import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useLiveWorkout } from '../workout/provider';

/**
 * Opens the live workout when the app starts with one in progress (it was
 * killed mid-workout). Only what the first read of the database finds counts:
 * one started or minimized since stays where the person left it.
 */
export function ReopenWorkout() {
  const { snap } = useLiveWorkout();
  const router = useRouter();
  const decided = useRef(false);
  const loaded = snap?.loaded ?? false;
  const running = !!snap?.session;
  useEffect(() => {
    if (!loaded || decided.current) return;
    decided.current = true;
    if (running) router.navigate('/workout');
  }, [loaded, running, router]);
  return null;
}
