import type { z } from 'zod';
import { MACRO_SYNC_WIRE, syncWireSchemas, type SyncWireSchemas } from '../api/sync.js';
import { SYNC_SCHEMA, SYNC_TABLES, syncKeyColumn, syncRowSchemas, type SyncTable } from './rows.js';

/**
 * A sync domain: one app's set of synced tables, served at
 * `/{name}/v1/sync/*` with the same protocol (`api/sync.ts`). Domains share
 * the account's `rev` counter; each one's pull, bootstrap and status see only
 * its own tables. Adding a domain means defining its row schemas here and
 * registering its Postgres tables in the API's `services/sync.ts`.
 */
export interface SyncDomainDef<T extends string = string> {
  /** URL segment and registry key. */
  name: string;
  /** OpenAPI tag for the domain's sync routes. */
  tag: string;
  /** The app schema versions whose rows this server understands. */
  schema: { readonly min: number; readonly max: number };
  tables: readonly T[];
  /** Row shapes, exactly as the app stores them. */
  rows: { readonly [K in T]: z.ZodObject };
  /** The column that identifies a row. (A method, so any domain widens to `SyncDomainDef<string>`.) */
  keyColumn(table: T): 'id' | 'key';
  wire: SyncWireSchemas<T>;
}

/** Defines a new domain; `idPrefix` names its OpenAPI components (e.g. `Fitness`). */
export function defineSyncDomain<T extends string>(def: {
  name: string;
  tag: string;
  idPrefix: string;
  schema: { min: number; max: number };
  rows: { readonly [K in T]: z.ZodObject };
  keyColumn?: (table: T) => 'id' | 'key';
}): SyncDomainDef<T> {
  const tables = Object.keys(def.rows) as T[];
  if (tables.length === 0) throw new Error(`sync domain ${def.name} has no tables`);
  return {
    name: def.name,
    tag: def.tag,
    schema: def.schema,
    tables,
    rows: def.rows,
    keyColumn: def.keyColumn ?? (() => 'id'),
    wire: syncWireSchemas(tables, def.idPrefix),
  };
}

/** The MacroTracker app's tables (the original domain). */
export const MACRO_SYNC: SyncDomainDef<SyncTable> = {
  name: 'macro',
  tag: 'sync',
  schema: SYNC_SCHEMA,
  tables: SYNC_TABLES,
  rows: syncRowSchemas,
  keyColumn: syncKeyColumn,
  wire: MACRO_SYNC_WIRE,
};
