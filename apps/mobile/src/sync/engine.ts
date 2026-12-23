import {
  SyncEngine as CoreEngine,
  type SyncEngineOptions as CoreOptions,
} from '@macrotracker/mobile-core/sync';
import type { FitnessTable } from '@macrotracker/shared';
import { LOCAL_SCHEMA_VERSION } from './types';

export type { SyncPhase, SyncSnapshot, SyncTrigger, Timers } from '@macrotracker/mobile-core/sync';

export type SyncEngineOptions = Omit<CoreOptions<FitnessTable>, 'schemaVersion'> & { schemaVersion?: number };

/** The sync engine at this build's fitness schema version. */
export class SyncEngine extends CoreEngine<FitnessTable> {
  constructor(o: SyncEngineOptions) {
    super({ ...o, schemaVersion: o.schemaVersion ?? LOCAL_SCHEMA_VERSION });
  }
}
