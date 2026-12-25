import { AppText, Page } from '@macrotracker/native-ui';
import type { ReactNode } from 'react';
import { usePhotoState } from '../provider';
import { NO_PHOTOS } from '../words';

/** Why the photos can't be shown, as text; null while they load and once they're there. */
export function usePhotosProblem(): string | null {
  const state = usePhotoState();
  return state === 'other-account' || state === 'error' ? NO_PHOTOS[state] : null;
}

/** A photo screen, or why it has no photos to show. */
export function WithPhotos({ children }: { children: ReactNode }) {
  const problem = usePhotosProblem();
  if (problem === null) return children;
  return (
    <Page>
      <AppText accessibilityRole="alert" color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
        {problem}
      </AppText>
    </Page>
  );
}
