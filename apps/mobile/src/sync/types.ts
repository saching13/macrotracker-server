import type {
  FitnessTable,
  SyncBootstrapBody,
  SyncBootstrapResponse,
  SyncPullResponse,
  SyncPushBody,
  SyncPushResponse,
  SyncResult,
  SyncRowState,
  SyncStatus,
} from '@macrotracker/shared';

/*
 * The sync engine's ports. The engine (engine.ts) is plain TypeScript with no
 * I/O of its own: it talks to the server through a SyncTransport and to the
 * phone's database through a LocalStore, so Jest runs it against a fake
 * server and an in-memory SQLite (sql.js) with no native modules.
 */

/**
 * The local schema version this build's tables are at, sent as
 * `schema_version` and checked against the server's FITNESS_SYNC_SCHEMA.
 * Bump it with a migration that changes the synced tables.
 */
export const LOCAL_SCHEMA_VERSION = 2;

export type Op = 'insert' | 'update' | 'delete';
export type WireRow = Record<string, unknown>;
export type RowState = SyncRowState<FitnessTable>;
export type PushResult = SyncResult<FitnessTable>;

/** A pending local change, as it will be pushed. */
export interface OutboxEntry {
  change_id: string;
  table: FitnessTable;
  id: string;
  op: Op;
  changed_at: string;
  /** Present for insert and update. */
  row?: WireRow;
  /** The server rev the edit was made on (null: the row has never come from the server). */
  base_rev: number | null;
}

/** Where this device is in the account's history. */
export interface SyncMeta {
  accountId: string | null;
  serverId: string | null;
  cursor: number;
  /** The local rows have been offered to this server (bootstrap). */
  bootstrapped: boolean;
  lastSyncedAt: string | null;
  /** Server clock minus device clock (ms), from the last status call. */
  clockOffsetMs: number;
  /**
   * The newest `changed_at` (ms) stamped here. Each edit is stamped after it,
   * so a re-measured offset can never make a later edit on this phone lose to
   * an earlier one.
   */
  lastChangeMs: number;
}

/** A local edit: `upsert` inserts or replaces the whole row; `delete` removes it. */
export type LocalWrite =
  { table: FitnessTable; op: 'upsert'; row: WireRow } | { table: FitnessTable; op: 'delete'; id: string };

export interface LocalStore {
  meta(): Promise<SyncMeta>;
  setMeta(patch: Partial<SyncMeta>): Promise<void>;

  /**
   * Applies edits and queues them for the server in one transaction. Rows are
   * validated against the shared row schemas and the domain's rules
   * (`fitnessRowRule`) first, so the server won't refuse them; an invalid row
   * throws (zod's error, or InvalidRowError) and nothing is written.
   * `accountId` (the signed-in account) tags untagged local data with it.
   */
  write(writes: LocalWrite[], options?: { accountId?: string | null }): Promise<void>;

  /**
   * Tags the local data with the signed-in account before syncing: untagged
   * data becomes this account's; another account's fully synced copy is
   * forgotten. Another account's unsynced changes stay, and the answer is
   * `mismatch` (sync must not send them to this account).
   */
  claim(accountId: string): Promise<'ok' | 'mismatch'>;

  /** Pending changes, oldest first. */
  outbox(limit: number): Promise<OutboxEntry[]>;
  pendingCount(): Promise<number>;
  rejectedCount(): Promise<number>;

  /**
   * Settles a push in one transaction: drops the sent changes the server
   * answered (an edit made meanwhile has already replaced its entry, under a
   * new change id, and stays), records rejections, and applies each result's
   * `current` row state unless the row has a pending change. A refused change
   * is undone: a refused new row is deleted, and otherwise the cursor moves
   * back to before the row's last known rev, so the next pull brings the
   * server's version back.
   */
  settlePush(sent: OutboxEntry[], results: PushResult[]): Promise<void>;

  /** Records rows a bootstrap refused (shown in the rejected count, never retried). */
  recordRejected(items: { table: FitnessTable; id: string; code: string; message: string }[]): Promise<void>;

  /**
   * The server is behind this device (restored from a backup at `serverRev`):
   * queues every row this device received above that rev (and has no pending
   * change for) as a change with a fresh id, at its received `changed_at`, so
   * the versions the server lost go back instead of its older copies winning;
   * then restarts from cursor 0 with a bootstrap. One transaction; returns how
   * many changes were queued.
   */
  requeueNewer(serverRev: number): Promise<number>;

  /** Applies a pull page (skipping rows with pending changes) and saves `next` as the cursor, in one transaction. */
  applyPull(changes: RowState[], next: number): Promise<void>;

  /** Live rows without a pending change, ordered by (table, id), after `after`; for bootstrap. */
  bootstrapRows(
    after: { table: FitnessTable; id: string } | null,
    limit: number,
  ): Promise<{ table: FitnessTable; id: string; row: WireRow }[]>;

  /** Forgets all local data and sync state (another account signed in). */
  reset(): Promise<void>;
}

/** The server's `/fitness/v1/sync/*`. Throws SyncHttpError or SyncNetworkError. */
export interface SyncTransport {
  status(o?: CallOptions): Promise<SyncStatus>;
  push(body: SyncPushBody<FitnessTable>, o?: CallOptions): Promise<SyncPushResponse<FitnessTable>>;
  pull(since: number, limit: number, o?: CallOptions): Promise<SyncPullResponse<FitnessTable>>;
  bootstrap(body: SyncBootstrapBody<FitnessTable>, o?: CallOptions): Promise<SyncBootstrapResponse>;
}

export interface CallOptions {
  /** Aborts the request (the engine was stopped: signed out). Rejects with SyncAbortedError. */
  signal?: AbortSignal;
}

/** The request was abandoned because its engine stopped; nothing more may be done for it. */
export class SyncAbortedError extends Error {
  constructor() {
    super('Sync stopped');
    this.name = 'SyncAbortedError';
  }
}

/** A local edit the server's domain rules would refuse (`fitnessRowRule`). */
export class InvalidRowError extends Error {
  readonly code = 'invalid_row';
  constructor(
    readonly table: FitnessTable,
    message: string,
  ) {
    super(`${table}: ${message}`);
    this.name = 'InvalidRowError';
  }
}

/** The server answered with an error (`{error: {code, message}}`). */
export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'SyncHttpError';
  }
}

/** No answer: offline, timed out, or the connection dropped (the server may still have acted). */
export class SyncNetworkError extends Error {
  constructor(message = 'No connection to the server', options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SyncNetworkError';
  }
}
