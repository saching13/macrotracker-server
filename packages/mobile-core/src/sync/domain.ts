import type { SyncDomainDef } from '@macrotracker/shared';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { WireRow } from './types';

/** One app's sync domain as its phone stores it: the shared definition and the local tables. */
export interface LocalDomain<T extends string> {
  /** Name (the URL segment), tables, row schemas and each table's key column. */
  def: SyncDomainDef<T>;
  /**
   * The Drizzle tables, by wire name. Their property names are the wire
   * names, so a selected row is a wire row; each has the domain's key column
   * as its primary key.
   */
  tables: Record<T, SQLiteTable>;
  /** The schema version this build's tables are at, sent as `schema_version`. */
  schemaVersion: number;
  /** Rules beyond the row schemas that the server also checks: why a row is refused, or null. */
  rowRule?: (table: T, row: WireRow) => string | null;
  /**
   * Only some of the domain's tables (`def.tables`): pulls ask for these, and
   * the store drops others a server sends anyway (one that doesn't know the
   * pull's `tables`).
   */
  part?: boolean;
}
