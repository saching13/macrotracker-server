import type { PhotoPose } from '@macrotracker/shared';

/** What a new photo can be. One that's `other`, from another app, is shown but not offered. */
export const OFFERED_POSES = ['front', 'side', 'back'] as const satisfies readonly PhotoPose[];
