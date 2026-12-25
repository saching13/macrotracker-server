import { z } from 'zod';
import { SYNC_TABLES, type SyncTable } from '../sync/rows.js';

/**
 * Offline-first, per-row sync (plan-11 › Sync protocol).
 *
 * - Every accepted write gets the account's next `rev`; pulling `since` a rev
 *   returns the current state of every row changed after it, in rev order.
 * - Conflicts are last-write-wins on `changed_at`, on the server's clock: each
 *   reply carries `server_now`, the app stamps edits with its offset-corrected
 *   time, and the server shifts a push's stamps by any remaining difference
 *   between `client_now` and its own clock.
 * - Deletes are explicit tombstones and win over later edits. Only an `insert`
 *   (the app re-creating the row, e.g. undo) brings a deleted row back.
 *
 * Each sync domain (`macro`, `fitness`; see `sync/domain.ts`) speaks
 * this same protocol over its own tables. The `rev` counter is the account's,
 * shared by every domain, so a domain's revs have gaps where another domain
 * wrote.
 */

export const SYNC_PUSH_MAX = 500;
export const SYNC_PULL_MAX = 1000;
export const SYNC_BOOTSTRAP_MAX = 1000;

const rowId = z.string().min(1).max(128);
const row = z.record(z.string(), z.unknown()).meta({
  description: 'The row as the app stores it (snake_case columns); see packages/shared/src/sync/rows.ts.',
});

export const syncOp = z.enum(['insert', 'update', 'delete']);

export const syncResultKind = z.enum([
  /** The write is now the row's current version. */
  'applied',
  /** The server already has a newer version, or the row was deleted; see `current`. */
  'stale',
  /** Invalid; `error` says why. Retrying the same change won't help. */
  'rejected',
]);

/** A pull's query, for any domain; each domain's `pullQuery` adds its tables. */
export const syncPullQuery = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(SYNC_PULL_MAX).default(500),
});

/**
 * The request and response schemas that name a domain's tables. `idPrefix`
 * keeps each domain's OpenAPI components apart (`''` for macro, so its
 * components keep their original names). Call once per domain.
 */
export function syncWireSchemas<T extends string>(tables: readonly T[], idPrefix: string) {
  const table = z.enum(tables as unknown as [T, ...T[]]);

  const change = z.object({
    /** Client-generated; replaying a change is harmless. */
    change_id: z.uuid(),
    table,
    id: rowId,
    op: syncOp,
    changed_at: z.iso.datetime({ offset: true }),
    /** Required for insert and update; ignored for delete. */
    row: row.optional(),
  });

  const pushBody = z.object({
    /** The app's Drift schema version. */
    schema_version: z.number().int(),
    /** The app's clock when it sent this push. */
    client_now: z.iso.datetime({ offset: true }),
    changes: z.array(change).max(SYNC_PUSH_MAX),
  });

  /** A row's state on the server: its data, or a tombstone. */
  const rowState = z
    .object({
      table,
      id: rowId,
      rev: z.number().int(),
      changed_at: z.string(),
      deleted: z.boolean(),
      /** Absent for tombstones. */
      row: row.optional(),
    })
    .meta({ id: `${idPrefix}SyncRowState` });

  const result = z
    .object({
      change_id: z.uuid(),
      result: syncResultKind,
      /** This change was already received earlier; `result` is from then. */
      duplicate: z.boolean(),
      rev: z.number().int().optional(),
      /**
       * The row's current server state when it may differ from what the app
       * holds (stale or duplicate). The app applies it unless it has a newer
       * pending local change to the row.
       */
      current: rowState.nullable().optional(),
      error: z.object({ code: z.string(), message: z.string() }).optional(),
    })
    .meta({ id: `${idPrefix}SyncResult` });

  const pushResponse = z
    .object({
      results: z.array(result),
      rev: z.number().int(),
      server_now: z.string(),
    })
    .meta({ id: `${idPrefix}SyncPushResponse` });

  const pullResponse = z
    .object({
      changes: z.array(rowState),
      /** Pass as `since` for the next page (or the next sync). */
      next: z.number().int(),
      has_more: z.boolean(),
      server_now: z.string(),
    })
    .meta({ id: `${idPrefix}SyncPullResponse` });

  const pullQuery = syncPullQuery.extend({
    /** Only these tables' rows, for an app that keeps some of the domain; `next` means the same. */
    tables: z
      .string()
      .meta({ description: "Only these of the domain's tables, separated by commas (all when left out)." })
      .transform((names) => names.split(','))
      .pipe(z.array(table))
      .optional(),
  });

  const bootstrapBody = z.object({
    schema_version: z.number().int(),
    rows: z.array(z.object({ table, row })).min(1).max(SYNC_BOOTSTRAP_MAX),
  });

  return { table, change, pushBody, rowState, result, pushResponse, pullQuery, pullResponse, bootstrapBody };
}
export type SyncWireSchemas<T extends string = string> = ReturnType<typeof syncWireSchemas<T>>;

/** The macro domain's wire schemas (the original, unprefixed components). */
export const MACRO_SYNC_WIRE = syncWireSchemas(SYNC_TABLES, '');

export const syncChange = MACRO_SYNC_WIRE.change;
export const syncPushBody = MACRO_SYNC_WIRE.pushBody;
export const syncRowState = MACRO_SYNC_WIRE.rowState;
export const syncResult = MACRO_SYNC_WIRE.result;
export const syncPushResponse = MACRO_SYNC_WIRE.pushResponse;
export const syncPullResponse = MACRO_SYNC_WIRE.pullResponse;
export const syncBootstrapBody = MACRO_SYNC_WIRE.bootstrapBody;

// Types for any domain's tables (`T`); macro's by default.
type MacroChange = z.infer<typeof syncChange>;
export type SyncChange<T extends string = SyncTable> = Omit<MacroChange, 'table'> & { table: T };
export type SyncPushBody<T extends string = SyncTable> = Omit<z.infer<typeof syncPushBody>, 'changes'> & {
  changes: SyncChange<T>[];
};
export type SyncRowState<T extends string = SyncTable> = Omit<z.infer<typeof syncRowState>, 'table'> & {
  table: T;
};
export type SyncResult<T extends string = SyncTable> = Omit<z.infer<typeof syncResult>, 'current'> & {
  current?: SyncRowState<T> | null | undefined;
};
export type SyncPushResponse<T extends string = SyncTable> = Omit<
  z.infer<typeof syncPushResponse>,
  'results'
> & { results: SyncResult<T>[] };
export type SyncPullResponse<T extends string = SyncTable> = Omit<
  z.infer<typeof syncPullResponse>,
  'changes'
> & { changes: SyncRowState<T>[] };
export type SyncBootstrapBody<T extends string = SyncTable> = Omit<
  z.infer<typeof syncBootstrapBody>,
  'rows'
> & {
  rows: { table: T; row: Record<string, unknown> }[];
};

// Table-independent; shared by every domain.

export const syncBootstrapResponse = z
  .object({
    /** Rows the server didn't have. */
    inserted: z.number().int(),
    /** Rows the server already had (its version stays) or had deleted. */
    skipped: z.number().int(),
    rejected: z.array(z.object({ index: z.number().int(), code: z.string(), message: z.string() })),
    rev: z.number().int(),
    server_now: z.string(),
  })
  .meta({ id: 'SyncBootstrapResponse' });
export type SyncBootstrapResponse = z.infer<typeof syncBootstrapResponse>;

export const syncStatus = z
  .object({
    /** The account the data belongs to; the app tags its local copy with it. */
    account_id: z.uuid(),
    /** Stable per server; changes only if the server is rebuilt from scratch. */
    server_id: z.uuid(),
    /** The account's rev (shared by every domain). */
    rev: z.number().int(),
    /** No live rows in this domain yet: a connecting app can upload its data without asking. */
    empty: z.boolean(),
    schema: z.object({ min: z.number().int(), max: z.number().int() }),
    server_now: z.string(),
  })
  .meta({ id: 'SyncStatus' });
export type SyncStatus = z.infer<typeof syncStatus>;
