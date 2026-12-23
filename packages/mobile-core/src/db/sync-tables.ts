import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/*
 * Sync bookkeeping (device-only, never synced), the same in every app. An
 * app's Drizzle schema re-exports these tables, so its own migrations create
 * them: a change here is a migration in each app. `tbl` is a wire table name
 * and `row_id` the value of that table's key column.
 *
 * Import nothing but Drizzle: drizzle-kit loads this file in plain Node.
 */

/**
 * Local changes not yet acknowledged by the server, oldest first. At most one
 * per row: a later edit replaces the pending one (newest row, new change id).
 */
export const sync_outbox = sqliteTable(
  'sync_outbox',
  {
    seq: integer().primaryKey({ autoIncrement: true }),
    change_id: text().notNull().unique(),
    tbl: text().notNull(),
    row_id: text().notNull(),
    op: text().$type<'insert' | 'update' | 'delete'>().notNull(),
    /** Server-clock ISO time of the edit (device clock + the last measured offset). */
    changed_at: text().notNull(),
    /** The row as written; null for deletes. */
    row: text({ mode: 'json' }).$type<Record<string, unknown>>(),
    /** The server rev the edit was made on top of (null: never synced). Diagnostic; the server resolves by time. */
    base_rev: integer(),
  },
  (t) => [uniqueIndex('sync_outbox_row_idx').on(t.tbl, t.row_id)],
);

/**
 * The server rev and `changed_at` of each row as last received (for
 * `base_rev`, and to send back what a server restored from a backup lost).
 */
export const sync_row_revs = sqliteTable(
  'sync_row_revs',
  {
    tbl: text().notNull(),
    row_id: text().notNull(),
    rev: integer().notNull(),
    /** Server-clock ISO time of that version (null: recorded before this column). */
    changed_at: text(),
  },
  (t) => [uniqueIndex('sync_row_revs_pk').on(t.tbl, t.row_id)],
);

/** Changes the server refused (`rejected`): kept to show and diagnose, never retried. */
export const sync_rejected = sqliteTable('sync_rejected', {
  change_id: text().primaryKey(),
  tbl: text().notNull(),
  row_id: text().notNull(),
  code: text().notNull(),
  message: text().notNull(),
  at: text().notNull(),
});

/** One row (id 1): where this device is in the account's history. */
export const sync_state = sqliteTable('sync_state', {
  id: integer().primaryKey(),
  /** The account the local data belongs to (null until the first sync). */
  account_id: text(),
  server_id: text(),
  /** The `next` of the last pull page applied. */
  cursor: integer().notNull().default(0),
  /** The local rows have been offered to this server (bootstrap) since connecting to it. */
  bootstrapped: integer({ mode: 'boolean' }).notNull().default(false),
  last_synced_at: text(),
  /** server clock − device clock, from the last status call. */
  clock_offset_ms: integer().notNull().default(0),
  /** The newest `changed_at` (ms) this device has stamped; stamps only go forward. */
  last_change_ms: integer().notNull().default(0),
});

export const syncTables = { sync_state, sync_outbox, sync_row_revs, sync_rejected } as const;
