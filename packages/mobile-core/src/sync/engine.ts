import { SYNC_BOOTSTRAP_MAX, SYNC_PULL_MAX, SYNC_PUSH_MAX } from '@macrotracker/shared';
import { backoffDelay } from './backoff';
import {
  SyncAbortedError,
  SyncHttpError,
  SyncNetworkError,
  type CallOptions,
  type LocalStore,
  type OutboxEntry,
  type SyncMeta,
  type SyncTransport,
} from './types';

/*
 * The sync engine: the client half of /{domain}/v1/sync, for any domain (see
 * packages/shared/src/api/sync.ts and apps/api/src/services/sync.ts).
 *
 * One run:
 *  0. claim: tag the local data with the signed-in account (untagged data
 *     becomes its); another account's unsynced changes block sync.
 *  1. status: check the schema range, measure the clock offset, and compare
 *     the account, server and rev with what this device last saw.
 *  2. bootstrap, when this device hasn't offered its rows to this server yet
 *     (first connect, a different server, or a server restored from a
 *     backup): uploads the local rows that have no pending change. The server
 *     adds the ones it lacks and keeps its own version of the rest; an empty
 *     server simply receives everything. Rows it refuses are recorded as
 *     rejected. A server behind this device's cursor (restored from a backup)
 *     first gets every version it lost queued back as a change, so its older
 *     copies don't win.
 *  3. push the outbox in batches. Applied changes leave the outbox; stale and
 *     duplicate results carry the server's row, which replaces the local one
 *     unless the row has been edited again meanwhile; rejected changes are set
 *     aside (they'd never succeed) and undone locally, so the phone ends up
 *     with the server's row. Local writes check the same domain rules first,
 *     so a rejection means the server's rules are newer than the app's.
 *  4. pull from the cursor, page by page, never overwriting a row with a
 *     pending change. When caught up the server's `next` jumps to the
 *     account's rev, so a later status with the same rev means nothing new.
 *
 * Conflicts are the server's: last writer wins by `changed_at` on its clock,
 * and deletes win over later updates (only an insert brings a row back). The
 * engine only has to never lose a pending change and always end up holding
 * the server's current rows, which
 * `apps/mobile/__tests__/sync/convergence.test.ts` checks on several devices
 * against a fake server with the same semantics.
 *
 * Runs never overlap; a trigger during a run queues one more. An engine
 * belongs to one session: stop() (sign-out) aborts its requests, and it
 * never calls the server or writes to the store after that. Failures retry
 * with exponential backoff and jitter when they might pass (no connection,
 * 5xx, 429, 401 while the session refreshes); other errors wait for the next
 * trigger. A schema mismatch or a different account blocks sync until the
 * app is updated (or the user resolves it): retrying can't help. An optional
 * engine takes a 404 as "this server doesn't have the domain": no error, the
 * changes wait, and only a start or a manual sync asks again.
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
  /** False once the server said it doesn't have the domain (`optional`); absent until it has. */
  served?: boolean;
}

export type SyncTrigger = 'start' | 'foreground' | 'manual' | 'local-write' | 'retry';

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SyncEngineOptions<T extends string> {
  store: LocalStore<T>;
  /** Bound to this engine's session: it must never send another session's token. */
  transport: SyncTransport<T>;
  /** The signed-in account (its user id), when known: the local data is tagged with it before syncing. */
  accountId?: string | null;
  /** Device clock (ms). */
  now?: () => number;
  random?: () => number;
  timers?: Timers;
  /** The schema version of the store's tables, sent with every push and bootstrap. */
  schemaVersion: number;
  pushBatch?: number;
  pullLimit?: number;
  bootstrapBatch?: number;
  /** Quiet time after a local edit before syncing it. */
  debounceMs?: number;
  /** Longest a stream of edits can hold sync off. */
  maxDebounceMs?: number;
  backoff?: { baseMs?: number; maxMs?: number };
  /** The server may not have this domain: its 404 isn't an error (`served: false`). */
  optional?: boolean;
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

/** Throws when an app at this schema version can't sync with a server that takes these. */
export function checkSchema(version: number, server: { min: number; max: number }): void {
  if (version < server.min) {
    throw new Blocked('app_update_required', 'Update the app to sync with this server');
  }
  if (version > server.max) {
    throw new Blocked('server_update_required', 'This server is older than the app; update the server');
  }
}

const ACCOUNT_MISMATCH =
  "This phone has unsynced changes from another account; sign in to that account to send them, or reset this phone's sync data";

const BLOCKING_CODES = new Set(['app_update_required', 'server_update_required']);
/** Runs one sync can make in a row (more queued edits, cursor_ahead) before yielding. */
const MAX_ROUNDS = 20;

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class SyncEngine<T extends string> {
  private readonly store: LocalStore<T>;
  private readonly transport: SyncTransport<T>;
  private readonly accountId: string | null;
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
  private readonly optional: boolean;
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
  /** Aborted by stop(): in-flight requests are dropped and nothing more is written. */
  private readonly abort = new AbortController();

  constructor(o: SyncEngineOptions<T>) {
    this.store = o.store;
    this.transport = o.transport;
    this.accountId = o.accountId ?? null;
    this.now = o.now ?? Date.now;
    this.random = o.random ?? Math.random;
    this.timers = o.timers ?? realTimers;
    this.schemaVersion = o.schemaVersion;
    this.pushBatch = Math.min(o.pushBatch ?? 200, SYNC_PUSH_MAX);
    this.pullLimit = Math.min(o.pullLimit ?? 500, SYNC_PULL_MAX);
    this.bootstrapBatch = Math.min(o.bootstrapBatch ?? 500, SYNC_BOOTSTRAP_MAX);
    this.debounceMs = o.debounceMs ?? 2_000;
    this.maxDebounceMs = o.maxDebounceMs ?? 10_000;
    this.backoff = o.backoff ?? {};
    this.optional = o.optional ?? false;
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
   * is already scheduled or sync is blocked. Once the server said it doesn't
   * have the domain, only a start or a manual sync asks it again.
   */
  trigger(reason: SyncTrigger): void {
    if (this.stopped) return;
    if (reason === 'local-write') {
      void this.refreshCounts().catch(this.onError);
      if (this.snap.phase === 'blocked' || this.snap.served === false || this.retryTimer !== null) return;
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
    if (reason === 'foreground' && this.snap.served === false) return;
    if (reason === 'manual' || reason === 'foreground') this.failures = 0;
    void this.sync();
  }

  /**
   * Stops timers, aborts the run in progress (its requests and any writes it
   * had left) and ignores further triggers: signed out.
   */
  stop(): void {
    this.stopped = true;
    this.clearTimers();
    this.abort.abort();
  }

  /** Throws once stopped: checked before every request and every store write. */
  private live(): void {
    if (this.abort.signal.aborted) throw new SyncAbortedError();
  }

  /** A request on this engine's session; its answer is dropped if the engine stopped meanwhile. */
  private async call<R>(send: (o: CallOptions) => Promise<R>): Promise<R> {
    this.live();
    const res = await send({ signal: this.abort.signal });
    this.live();
    return res;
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
        // A sync asked for during the run (or more rounds needed) that nothing will start: start it.
        if (this.again && !this.stopped && this.retryTimer === null && this.snap.phase !== 'blocked') {
          this.followUp();
        }
        return this.snap;
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private followUp() {
    if (this.debounceTimer !== null) return; // a local edit's sync is already on its way
    this.debounceTimer = this.timers.setTimeout(() => {
      this.debounceTimer = null;
      void this.sync();
    }, 0);
  }

  /** One run with its error handling; false if it failed. */
  private async attempt(): Promise<boolean> {
    this.set({ phase: 'syncing' });
    try {
      await this.run();
      this.live();
      this.failures = 0;
      const pending = await this.store.pendingCount();
      this.set({
        phase: 'idle',
        error: null,
        pending,
        rejected: await this.store.rejectedCount(),
        lastSyncedAt: new Date(this.now()).toISOString(),
      });
      this.live();
      await this.store.setMeta({ lastSyncedAt: this.snap.lastSyncedAt });
      // Edits made during the run's last push: go again.
      if (pending > 0) this.again = true;
      return true;
    } catch (e) {
      // Stopped (signed out): this engine is done; leave everything as it is.
      if (e instanceof SyncAbortedError || this.stopped) return false;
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
    if (this.optional && e instanceof SyncHttpError && e.status === 404) {
      // Nor does anything asked for during this run ask again.
      this.again = false;
      this.clearTimers();
      this.failures = 0;
      this.set({ phase: 'idle', served: false, error: null, retryAt: null });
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
    let behind = false;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      try {
        await this.round(behind);
        return;
      } catch (e) {
        // The server is behind this device (restored from a backup): give it back
        // what it lost, then start over from 0.
        if (e instanceof SyncHttpError && e.code === 'cursor_ahead') {
          behind = true;
          continue;
        }
        throw e;
      }
    }
  }

  private async round(behind: boolean): Promise<void> {
    if (this.accountId !== null) {
      this.live();
      if ((await this.store.claim(this.accountId)) === 'mismatch') {
        throw new Blocked('account_mismatch', ACCOUNT_MISMATCH);
      }
    }
    const sentAt = this.now();
    const status = await this.call((o) => this.transport.status(o));
    if (this.snap.served === false) this.set({ served: true });
    // The server read its clock somewhere between sending and receiving: assume halfway.
    const offset = Date.parse(status.server_now) - (sentAt + this.now()) / 2;
    checkSchema(this.schemaVersion, status.schema);
    if (this.accountId !== null && status.account_id !== this.accountId) {
      throw new Blocked('account_mismatch', 'The server answered for another account; sign in again');
    }

    let meta = await this.store.meta();
    if (meta.accountId !== null && meta.accountId !== status.account_id) {
      // Another account's synced copy is forgotten (nothing of it may reach this
      // one); its unsynced changes (and other held work) block.
      this.live();
      if ((await this.store.claim(status.account_id)) === 'mismatch') {
        throw new Blocked('account_mismatch', ACCOUNT_MISMATCH);
      }
      meta = await this.store.meta();
    }
    const patch: Partial<SyncMeta> = { clockOffsetMs: offset };
    if (meta.accountId !== status.account_id || meta.serverId !== status.server_id) {
      // First connect, or a server rebuilt from scratch: offer our rows, then pull everything.
      Object.assign(patch, {
        accountId: status.account_id,
        serverId: status.server_id,
        cursor: 0,
        bootstrapped: false,
      });
    } else if (behind || status.rev < meta.cursor) {
      // Restored from a backup: the versions it lost go back as changes, ahead of its older copies.
      this.live();
      await this.store.requeueNewer(status.rev);
    }
    this.live();
    await this.store.setMeta(patch);
    meta = await this.store.meta();

    let latest = status.rev;
    if (!meta.bootstrapped) {
      latest = Math.max(latest, await this.bootstrap());
      this.live();
      await this.store.setMeta({ bootstrapped: true });
    }
    const pushed = await this.pushAll(offset);
    // A refused change may have moved the cursor back to bring the server's row again.
    const { cursor } = await this.store.meta();
    if (pushed || latest !== cursor) await this.pullAll(cursor);
  }

  /** Offers the local rows; returns the server's rev after the last batch (-1 if nothing was sent). */
  private async bootstrap(): Promise<number> {
    let after: { table: T; id: string } | null = null;
    let rev = -1;
    for (;;) {
      const rows = await this.store.bootstrapRows(after, this.bootstrapBatch);
      if (rows.length === 0) return rev;
      const res = await this.call((o) =>
        this.transport.bootstrap(
          { schema_version: this.schemaVersion, rows: rows.map(({ table, row }) => ({ table, row })) },
          o,
        ),
      );
      rev = res.rev;
      const refused = res.rejected.flatMap((r) => {
        const row = rows[r.index];
        return row ? [{ table: row.table, id: row.id, code: r.code, message: r.message }] : [];
      });
      if (refused.length > 0) {
        this.live();
        await this.store.recordRejected(refused);
      }
      const last = rows.at(-1)!;
      after = { table: last.table, id: last.id };
      if (rows.length < this.bootstrapBatch) return rev;
    }
  }

  /** Pushes the outbox until it's empty; true if anything was sent. */
  private async pushAll(offset: number): Promise<boolean> {
    let sent = false;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const batch = await this.store.outbox(this.pushBatch);
      if (batch.length === 0) break;
      const res = await this.call((o) =>
        this.transport.push(
          {
            schema_version: this.schemaVersion,
            client_now: new Date(this.now() + offset).toISOString(),
            changes: batch.map(toChange),
          },
          o,
        ),
      );
      sent = true;
      this.live();
      await this.store.settlePush(batch, res.results);
      if (batch.length < this.pushBatch) break;
    }
    return sent;
  }

  private async pullAll(since: number): Promise<void> {
    let cursor = since;
    for (;;) {
      const page = await this.call((o) => this.transport.pull(cursor, this.pullLimit, o));
      this.live();
      await this.store.applyPull(page.changes, page.next);
      cursor = page.next;
      if (!page.has_more) return;
    }
  }
}

function toChange<T extends string>(e: OutboxEntry<T>) {
  return {
    change_id: e.change_id,
    table: e.table,
    id: e.id,
    op: e.op,
    changed_at: e.changed_at,
    ...(e.row ? { row: e.row } : {}),
  };
}
