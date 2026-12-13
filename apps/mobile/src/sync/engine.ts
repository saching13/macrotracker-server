import { SYNC_BOOTSTRAP_MAX, SYNC_PULL_MAX, SYNC_PUSH_MAX, type FitnessTable } from '@macrotracker/shared';
import { backoffDelay } from './backoff';
import {
  LOCAL_SCHEMA_VERSION,
  SyncHttpError,
  SyncNetworkError,
  type LocalStore,
  type OutboxEntry,
  type SyncTransport,
} from './types';

/*
 * The fitness sync engine: the client half of /fitness/v1/sync (see
 * packages/shared/src/api/sync.ts and apps/api/src/services/sync.ts).
 *
 * One run:
 *  1. status: check the schema range, measure the clock offset, and compare
 *     the account, server and rev with what this device last saw.
 *  2. bootstrap, when this device hasn't offered its rows to this server yet
 *     (first connect, a different server, or a server restored from a
 *     backup): uploads the local rows that have no pending change. The server
 *     adds the ones it lacks and keeps its own version of the rest; an empty
 *     server simply receives everything.
 *  3. push the outbox in batches. Applied changes leave the outbox; stale and
 *     duplicate results carry the server's row, which replaces the local one
 *     unless the row has been edited again meanwhile; rejected changes are set
 *     aside (they'd never succeed).
 *  4. pull from the cursor, page by page, never overwriting a row with a
 *     pending change. When caught up the server's `next` jumps to the
 *     account's rev, so a later status with the same rev means nothing new.
 *
 * Conflicts are the server's: last writer wins by `changed_at` on its clock,
 * and deletes win over later updates (only an insert brings a row back). The
 * engine only has to never lose a pending change and always end up holding
 * the server's current rows, which `__tests__/sync/convergence.test.ts` checks
 * on several devices against a fake server with the same semantics.
 *
 * Runs never overlap; a trigger during a run queues one more. Failures retry
 * with exponential backoff and jitter when they might pass (no connection,
 * 5xx, 429, 401 while the session refreshes); other errors wait for the next
 * trigger. A schema mismatch or a different account blocks sync until the
 * app is updated (or the user resolves it): retrying can't help.
 */

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'error' | 'blocked';

export interface SyncSnapshot {
  phase: SyncPhase;
  /** The end of the last successful run (ISO, device clock). */
  lastSyncedAt: string | null;
  /** Local changes the server hasn't acknowledged. */
  pending: number;
  /** Changes the server refused (kept locally, not retried). */
  rejected: number;
  error: { code: string; message: string } | null;
  /** When the next automatic retry is due (device ms), if one is scheduled. */
  retryAt: number | null;
}

export type SyncTrigger = 'start' | 'foreground' | 'manual' | 'local-write' | 'retry';

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SyncEngineOptions {
  store: LocalStore;
  transport: SyncTransport;
  /** Device clock (ms). */
  now?: () => number;
  random?: () => number;
  timers?: Timers;
  schemaVersion?: number;
  pushBatch?: number;
  pullLimit?: number;
  bootstrapBatch?: number;
  /** Quiet time after a local edit before syncing it. */
  debounceMs?: number;
  /** Longest a stream of edits can hold sync off. */
  maxDebounceMs?: number;
  backoff?: { baseMs?: number; maxMs?: number };
  /** Unexpected errors (not network or HTTP), for logging. */
  onError?: (error: unknown) => void;
}

/** Sync can't continue until something outside the engine changes. */
class Blocked extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const BLOCKING_CODES = new Set(['app_update_required', 'server_update_required']);
/** Runs one sync can make in a row (more queued edits, cursor_ahead) before yielding. */
const MAX_ROUNDS = 20;

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class SyncEngine {
  private readonly store: LocalStore;
  private readonly transport: SyncTransport;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly timers: Timers;
  private readonly schemaVersion: number;
  private readonly pushBatch: number;
  private readonly pullLimit: number;
  private readonly bootstrapBatch: number;
  private readonly debounceMs: number;
  private readonly maxDebounceMs: number;
  private readonly backoff: { baseMs?: number; maxMs?: number };
  private readonly onError: (error: unknown) => void;

  private snap: SyncSnapshot = {
    phase: 'idle',
    lastSyncedAt: null,
    pending: 0,
    rejected: 0,
    error: null,
    retryAt: null,
  };
  private readonly listeners = new Set<() => void>();
  private running: Promise<SyncSnapshot> | null = null;
  private again = false;
  private failures = 0;
  private retryTimer: unknown = null;
  private debounceTimer: unknown = null;
  private debounceStartedAt: number | null = null;
  private stopped = false;

  constructor(o: SyncEngineOptions) {
    this.store = o.store;
    this.transport = o.transport;
    this.now = o.now ?? Date.now;
    this.random = o.random ?? Math.random;
    this.timers = o.timers ?? realTimers;
    this.schemaVersion = o.schemaVersion ?? LOCAL_SCHEMA_VERSION;
    this.pushBatch = Math.min(o.pushBatch ?? 200, SYNC_PUSH_MAX);
    this.pullLimit = Math.min(o.pullLimit ?? 500, SYNC_PULL_MAX);
    this.bootstrapBatch = Math.min(o.bootstrapBatch ?? 500, SYNC_BOOTSTRAP_MAX);
    this.debounceMs = o.debounceMs ?? 2_000;
    this.maxDebounceMs = o.maxDebounceMs ?? 10_000;
    this.backoff = o.backoff ?? {};
    this.onError = o.onError ?? (() => undefined);
  }

  // ── observing ──

  getSnapshot = (): SyncSnapshot => this.snap;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<SyncSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  /** Re-reads the pending and rejected counts (after a local edit, or at start). */
  async refreshCounts(): Promise<void> {
    const [pending, rejected, meta] = await Promise.all([
      this.store.pendingCount(),
      this.store.rejectedCount(),
      this.store.meta(),
    ]);
    this.set({ pending, rejected, lastSyncedAt: this.snap.lastSyncedAt ?? meta.lastSyncedAt });
  }

  // ── triggers ──

  /**
   * Asks for a sync. Manual and foreground syncs run now (and reset the
   * backoff); a local edit waits for a quiet moment, and not while a retry
   * is already scheduled or sync is blocked.
   */
  trigger(reason: SyncTrigger): void {
    if (this.stopped) return;
    if (reason === 'local-write') {
      void this.refreshCounts().catch(this.onError);
      if (this.snap.phase === 'blocked' || this.retryTimer !== null) return;
      const now = this.now();
      this.debounceStartedAt ??= now;
      const wait = Math.max(0, Math.min(this.debounceMs, this.debounceStartedAt + this.maxDebounceMs - now));
      if (this.debounceTimer !== null) this.timers.clearTimeout(this.debounceTimer);
      this.debounceTimer = this.timers.setTimeout(() => {
        this.debounceTimer = null;
        void this.sync();
      }, wait);
      return;
    }
    if (reason === 'retry' && this.snap.phase === 'blocked') return;
    if (reason === 'manual' || reason === 'foreground') this.failures = 0;
    void this.sync();
  }

  /** Stops timers and ignores further triggers (signed out). A run in progress finishes. */
  stop(): void {
    this.stopped = true;
    this.clearTimers();
  }

  private clearTimers() {
    if (this.retryTimer !== null) this.timers.clearTimeout(this.retryTimer);
    if (this.debounceTimer !== null) this.timers.clearTimeout(this.debounceTimer);
    this.retryTimer = null;
    this.debounceTimer = null;
    this.debounceStartedAt = null;
  }

  /** Syncs now (or right after the run in progress) and resolves with the resulting state. */
  sync(): Promise<SyncSnapshot> {
    this.again = true;
    if (this.running) return this.running;
    this.running = (async () => {
      try {
        for (let i = 0; this.again && !this.stopped && i < MAX_ROUNDS; i++) {
          this.again = false;
          this.clearTimers();
          if (this.snap.retryAt !== null) this.set({ retryAt: null });
          if (!(await this.attempt())) break;
        }
        return this.snap;
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** One run with its error handling; false if it failed. */
  private async attempt(): Promise<boolean> {
    this.set({ phase: 'syncing' });
    try {
      await this.run();
      this.failures = 0;
      const pending = await this.store.pendingCount();
      this.set({
        phase: 'idle',
        error: null,
        pending,
        rejected: await this.store.rejectedCount(),
        lastSyncedAt: new Date(this.now()).toISOString(),
      });
      await this.store.setMeta({ lastSyncedAt: this.snap.lastSyncedAt });
      // Edits made during the run's last push: go again.
      if (pending > 0) this.again = true;
      return true;
    } catch (e) {
      await this.refreshCounts().catch(() => undefined);
      this.fail(e);
      return false;
    }
  }

  private fail(e: unknown) {
    if (e instanceof Blocked) {
      this.set({ phase: 'blocked', error: { code: e.code, message: e.message } });
      return;
    }
    if (e instanceof SyncHttpError && BLOCKING_CODES.has(e.code)) {
      this.set({ phase: 'blocked', error: { code: e.code, message: e.message } });
      return;
    }
    const retryable =
      e instanceof SyncNetworkError ||
      (e instanceof SyncHttpError && (e.status >= 500 || [401, 408, 429].includes(e.status)));
    if (!(e instanceof SyncNetworkError) && !(e instanceof SyncHttpError)) this.onError(e);
    const error =
      e instanceof SyncHttpError || e instanceof SyncNetworkError
        ? { code: e instanceof SyncHttpError ? e.code : 'offline', message: e.message }
        : { code: 'internal', message: e instanceof Error ? e.message : String(e) };
    if (!retryable || this.stopped) {
      this.set({ phase: 'error', error, retryAt: null });
      return;
    }
    this.failures += 1;
    const delay = backoffDelay(this.failures, this.random, this.backoff);
    this.retryTimer = this.timers.setTimeout(() => {
      this.retryTimer = null;
      this.trigger('retry');
    }, delay);
    this.set({
      phase: e instanceof SyncNetworkError ? 'offline' : 'error',
      error,
      retryAt: this.now() + delay,
    });
  }

  // ── the protocol ──

  private async run(): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      try {
        await this.round();
        return;
      } catch (e) {
        // The server is behind this device (restored from a backup): start over from 0
        // and offer it our rows again.
        if (e instanceof SyncHttpError && e.code === 'cursor_ahead') {
          await this.store.setMeta({ cursor: 0, bootstrapped: false });
          continue;
        }
        throw e;
      }
    }
  }

  private async round(): Promise<void> {
    const sentAt = this.now();
    const status = await this.transport.status();
    // The server read its clock somewhere between sending and receiving: assume halfway.
    const offset = Date.parse(status.server_now) - (sentAt + this.now()) / 2;
    const v = this.schemaVersion;
    if (v < status.schema.min) {
      throw new Blocked('app_update_required', 'Update the app to sync with this server');
    }
    if (v > status.schema.max) {
      throw new Blocked('server_update_required', 'This server is older than the app; update the server');
    }

    let meta = await this.store.meta();
    if (meta.accountId !== null && meta.accountId !== status.account_id) {
      if ((await this.store.pendingCount()) > 0) {
        throw new Blocked(
          'account_mismatch',
          "This phone has unsynced changes from another account; sign in to that account to send them, or reset this phone's data",
        );
      }
      // Another account's synced copy: nothing of it may reach this one.
      await this.store.reset();
      meta = await this.store.meta();
    }
    const patch: Parameters<LocalStore['setMeta']>[0] = { clockOffsetMs: offset };
    if (meta.accountId !== status.account_id || meta.serverId !== status.server_id) {
      // First connect, or a server rebuilt from scratch: offer our rows, then pull everything.
      Object.assign(patch, {
        accountId: status.account_id,
        serverId: status.server_id,
        cursor: 0,
        bootstrapped: false,
      });
    } else if (status.rev < meta.cursor) {
      Object.assign(patch, { cursor: 0, bootstrapped: false });
    }
    await this.store.setMeta(patch);
    meta = await this.store.meta();

    if (!meta.bootstrapped) {
      await this.bootstrap();
      await this.store.setMeta({ bootstrapped: true });
    }
    const pushed = await this.pushAll(offset);
    if (pushed || status.rev !== meta.cursor) await this.pullAll(meta.cursor);
  }

  private async bootstrap(): Promise<void> {
    let after: { table: FitnessTable; id: string } | null = null;
    for (;;) {
      const rows = await this.store.bootstrapRows(after, this.bootstrapBatch);
      if (rows.length === 0) return;
      const res = await this.transport.bootstrap({
        schema_version: this.schemaVersion,
        rows: rows.map(({ table, row }) => ({ table, row })),
      });
      if (res.rejected.length > 0) {
        this.onError(new Error(`bootstrap: the server refused ${res.rejected.length} rows`));
      }
      const last = rows.at(-1)!;
      after = { table: last.table, id: last.id };
      if (rows.length < this.bootstrapBatch) return;
    }
  }

  /** Pushes the outbox until it's empty; true if anything was sent. */
  private async pushAll(offset: number): Promise<boolean> {
    let sent = false;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const batch = await this.store.outbox(this.pushBatch);
      if (batch.length === 0) break;
      const res = await this.transport.push({
        schema_version: this.schemaVersion,
        client_now: new Date(this.now() + offset).toISOString(),
        changes: batch.map(toChange),
      });
      sent = true;
      await this.store.settlePush(batch, res.results);
      if (batch.length < this.pushBatch) break;
    }
    return sent;
  }

  private async pullAll(since: number): Promise<void> {
    let cursor = since;
    for (;;) {
      const page = await this.transport.pull(cursor, this.pullLimit);
      await this.store.applyPull(page.changes, page.next);
      cursor = page.next;
      if (!page.has_more) return;
    }
  }
}

function toChange(e: OutboxEntry) {
  return {
    change_id: e.change_id,
    table: e.table,
    id: e.id,
    op: e.op,
    changed_at: e.changed_at,
    ...(e.row ? { row: e.row } : {}),
  };
}
