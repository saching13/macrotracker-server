import type * as core from '@macrotracker/mobile-core/sync';
import type { FitnessTable } from '@macrotracker/shared';

/* packages/mobile-core's sync types, for the fitness domain. */

/**
 * The local schema version this build's tables are at, sent as
 * `schema_version` and checked against the server's FITNESS_SYNC_SCHEMA.
 * Bump it with a migration that changes the synced tables.
 */
export const LOCAL_SCHEMA_VERSION = 2;

export type RowState = core.RowState<FitnessTable>;
export type PushResult = core.PushResult<FitnessTable>;
export type OutboxEntry = core.OutboxEntry<FitnessTable>;
export type LocalWrite = core.LocalWrite<FitnessTable>;
export type LocalStore = core.LocalStore<FitnessTable>;
export type SyncTransport = core.SyncTransport<FitnessTable>;

export type { CallOptions, Op, SyncMeta, WireRow } from '@macrotracker/mobile-core/sync';
export {
  InvalidRowError,
  SyncAbortedError,
  SyncHttpError,
  SyncNetworkError,
} from '@macrotracker/mobile-core/sync';
