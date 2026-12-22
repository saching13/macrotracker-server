import { useRouter } from 'expo-router';
import { useCallback } from 'react';

/** Closes the live workout: back to what's under it, or to the Workout tab. */
export function useCloseLive(): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);
}
