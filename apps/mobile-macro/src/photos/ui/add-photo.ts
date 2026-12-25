import { startPhoto } from '@macrotracker/mobile-photos';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { routes } from '../../navigation/routes';

/** Take Photo and Choose Photo: opens the editor on what's taken or chosen, or says why not. */
export function useAddPhoto(): (from: 'camera' | 'library') => Promise<void> {
  const router = useRouter();
  return useCallback(
    async (from) => {
      const picked = await startPhoto(from);
      if (picked) router.navigate(routes.newPhoto(picked));
    },
    [router],
  );
}
