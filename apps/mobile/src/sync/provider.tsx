import { createSync } from '@macrotracker/mobile-core';
import { openFitnessDb } from '../db/client';
import { photoUploadsHeld } from '../photos/uploads';
import { fitnessDomain } from './domain';

/** Sync for the fitness domain. Photos waiting to upload count as unsynced changes. */
export const { SyncProvider, useSyncStatus, useLocalWrite, useLocalData } = createSync({
  open: openFitnessDb,
  domain: fitnessDomain,
  held: photoUploadsHeld,
});
