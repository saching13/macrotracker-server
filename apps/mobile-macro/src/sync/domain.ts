import type { LocalDomain } from '@macrotracker/mobile-core/sync';
import { MACRO_SYNC, type SyncTable } from '@macrotracker/shared';
import { macroTables } from '../db/schema';

/**
 * The local schema version this build's synced tables are at, checked against
 * the server's SYNC_SCHEMA. It stays 11 while the current app (Drift schema
 * 11) is in use: the columns added since are optional on the wire.
 */
export const LOCAL_SCHEMA_VERSION = 11;

/** The diary's domain on this phone, for packages/mobile-core's sync. */
export const macroDomain: LocalDomain<SyncTable> = {
  def: MACRO_SYNC,
  tables: macroTables,
  schemaVersion: LOCAL_SCHEMA_VERSION,
};
