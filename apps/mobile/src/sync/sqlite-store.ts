import {
  SqliteStore as CoreStore,
  type SqliteStoreOptions,
  type SyncDb,
} from '@macrotracker/mobile-core/sync';
import type { FitnessTable } from '@macrotracker/shared';
import { fitnessDomain } from './domain';

export type { HeldWork, SqliteStoreOptions, SyncDb, Tx } from '@macrotracker/mobile-core/sync';

/** The local store of the fitness tables. */
export class SqliteStore extends CoreStore<FitnessTable> {
  constructor(db: SyncDb, options: SqliteStoreOptions) {
    super(db, fitnessDomain, options);
  }
}
