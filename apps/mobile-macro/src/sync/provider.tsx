import { createSync } from '@macrotracker/mobile-core';
import { openMacroDb } from '../db/client';
import { macroDomain } from './domain';

/** Sync for the diary's domain. */
export const { SyncProvider, useSyncStatus, useLocalWrite, useLocalData, useServerChange } = createSync({
  open: openMacroDb,
  domain: macroDomain,
});
