import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { routes } from '../navigation/routes';

/*
 * Making a food for a screen that wants it back: the barcode screen, to offer
 * it for logging, or the ingredient list. A route's params can't hold a
 * function, so it waits here. One New Food is open at a time.
 */

export type OnSaved = (foodId: string) => void;
let waiting: OnSaved | null = null;

/** Who asked for the food being made; null when nobody waits for it. */
export const newFoodRequest = (): OnSaved | null => waiting;

/** Forgets a request whose form closed without saving. */
export function dropNewFood(request: OnSaved | null): void {
  if (waiting === request) waiting = null;
}

/** Tells whoever asked, once. */
export function finishNewFood(foodId: string): void {
  const saved = waiting;
  waiting = null;
  saved?.(foodId);
}

/**
 * Opens New Food with what's known filled in. `onSaved` gets the new food's id
 * once the form has closed, and isn't called when it's canceled.
 */
export function useNewFood(): (start: Parameters<typeof routes.newFood>[0], onSaved: OnSaved) => void {
  const router = useRouter();
  return useCallback(
    (start, onSaved) => {
      waiting = onSaved;
      // Not `push`: a double tap would open two.
      router.navigate(routes.newFood(start));
    },
    [router],
  );
}
