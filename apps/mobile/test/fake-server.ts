import {
  FITNESS_SYNC,
  FITNESS_SYNC_SCHEMA,
  fitnessRowSchemas,
  syncBootstrapResponse,
  syncStatus,
  type FitnessTable,
  type SyncBootstrapBody,
  type SyncBootstrapResponse,
  type SyncPullResponse,
  type SyncPushBody,
  type SyncPushResponse,
  type SyncStatus,
} from '@macrotracker/shared';
import {
  SyncHttpError,
  SyncNetworkError,
  type PushResult,
  type RowState,
  type SyncTransport,
} from '../src/sync/types';

/*
 * An in-memory /fitness/v1/sync with the server's semantics
 * (apps/api/src/services/sync.ts), for the engine's tests: one account-wide
 * rev counter, last writer wins on the server's clock, tombstones that only
 * an insert brings back, change-id receipts, bootstrap that keeps the server's
 * rows, `next` jumping to the account rev when caught up, and `cursor_ahead`.
 *
 * Bodies, rows and responses go through the shared zod wire schemas, so a
 * shape the real server would refuse fails here too. Keep it in step with
 * services/sync.ts; the optional live test (`test/live-sync.ts`) runs the
 * same engine against the real thing.
 */

interface Stored {
  table: FitnessTable;
  id: string;
  row: Record<string, unknown>;
  rev: number;
  changedAt: number;
  deleted: boolean;
}

const k = (table: string, id: string) => `${table}/${id}`;

/** Domain rules beyond the row schema (FITNESS_DOMAIN's check). */
function check(table: string, row: Record<string, unknown>): string | null {
  const ordered = (lo: unknown, hi: unknown) => typeof lo !== 'number' || typeof hi !== 'number' || lo <= hi;
  if (table === 'fit_routine_sets' && !ordered(row.reps_min, row.reps_max))
    return 'reps_min is more than reps_max';
  if (table === 'fit_settings' && !ordered(row.goal_weight_min_kg, row.goal_weight_max_kg)) {
    return 'goal_weight_min_kg is more than goal_weight_max_kg';
  }
  if (
    table === 'fit_workouts' &&
    typeof row.started_at === 'string' &&
    typeof row.ended_at === 'string' &&
    Date.parse(row.ended_at) < Date.parse(row.started_at)
  ) {
    return 'ended_at is before started_at';
  }
  if (table === 'fit_schedule_moves' && row.from_date === row.to_date) {
    return 'from_date and to_date are the same day';
  }
  if (
    table === 'fit_schedule' &&
    row.mode === 'weekly' &&
    Array.isArray(row.slots) &&
    row.slots.some((x: { slot?: unknown }) => typeof x.slot !== 'number' || x.slot < 1 || x.slot > 7)
  ) {
    return 'weekly slots are ISO weekdays, 1 (Monday) to 7';
  }
  return null;
}

export interface FakeServerOptions {
  /** The server's clock (ms). */
  now: () => number;
  accountId?: string;
  serverId?: string;
  schema?: { min: number; max: number };
}

export class FakeServer {
  rev = 0;
  rows = new Map<string, Stored>();
  receipts = new Map<string, { result: PushResult['result']; rev: number | null }>();
  accountId: string;
  serverId: string;
  schema: { min: number; max: number };
  readonly now: () => number;
  /** Requests served, by endpoint. */
  calls = { status: 0, push: 0, pull: 0, bootstrap: 0 };
  /** Push results by kind, across all requests. */
  results = { applied: 0, stale: 0, rejected: 0, duplicate: 0 };

  constructor(o: FakeServerOptions) {
    this.now = o.now;
    this.accountId = o.accountId ?? '00000000-0000-4000-8000-000000000001';
    this.serverId = o.serverId ?? '00000000-0000-4000-8000-0000000000aa';
    this.schema = o.schema ?? { ...FITNESS_SYNC_SCHEMA };
  }

  private iso = () => new Date(this.now()).toISOString();

  private checkSchema(v: number) {
    if (v < this.schema.min) throw new SyncHttpError(409, 'app_update_required', 'Update the app');
    if (v > this.schema.max) throw new SyncHttpError(409, 'server_update_required', 'Update the server');
  }

  private state(s: Stored): RowState {
    return {
      table: s.table,
      id: s.id,
      rev: s.rev,
      changed_at: new Date(s.changedAt).toISOString(),
      deleted: s.deleted,
      ...(s.deleted ? {} : { row: structuredClone(s.row) }),
    };
  }

  private parse(table: FitnessTable, raw: unknown, expectedId?: string) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return { error: { code: 'invalid_row', message: 'row must be an object' } };
    }
    const rule = check(table, raw as Record<string, unknown>);
    if (rule) return { error: { code: 'invalid_row', message: rule } };
    const parsed = fitnessRowSchemas[table].safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      return {
        error: { code: 'invalid_row', message: `${issue.path.join('.') || 'row'}: ${issue.message}` },
      };
    }
    const data = parsed.data as Record<string, unknown>;
    if (expectedId !== undefined && String(data.id) !== expectedId) {
      return { error: { code: 'id_mismatch', message: 'row id does not match the change id' } };
    }
    return { data };
  }

  status(): SyncStatus {
    this.calls.status++;
    return syncStatus.parse({
      account_id: this.accountId,
      server_id: this.serverId,
      rev: this.rev,
      empty: ![...this.rows.values()].some((r) => !r.deleted),
      schema: { ...this.schema },
      server_now: this.iso(),
    });
  }

  push(rawBody: SyncPushBody<FitnessTable>): SyncPushResponse<FitnessTable> {
    this.calls.push++;
    const body = FITNESS_SYNC.wire.pushBody.parse(rawBody) as SyncPushBody<FitnessTable>;
    this.checkSchema(body.schema_version);
    const now = this.now();
    const results: PushResult[] = [];
    for (const change of body.changes) {
      const earlier = this.receipts.get(change.change_id);
      if (earlier) {
        const cur = this.rows.get(k(change.table, change.id));
        results.push({
          change_id: change.change_id,
          result: earlier.result,
          duplicate: true,
          ...(earlier.rev == null ? {} : { rev: earlier.rev }),
          current: cur ? this.state(cur) : null,
        });
        continue;
      }
      const result = this.apply(change, body.client_now, now);
      results.push(result);
      this.receipts.set(change.change_id, { result: result.result, rev: result.rev ?? null });
    }
    for (const r of results) {
      this.results[r.result]++;
      if (r.duplicate) this.results.duplicate++;
    }
    return FITNESS_SYNC.wire.pushResponse.parse({
      results,
      rev: this.rev,
      server_now: new Date(now).toISOString(),
    }) as SyncPushResponse<FitnessTable>;
  }

  private apply(
    change: SyncPushBody<FitnessTable>['changes'][number],
    clientNow: string,
    now: number,
  ): PushResult {
    const base = { change_id: change.change_id, duplicate: false };
    // serverTime(): onto the server's clock, never into the future.
    const changedAt = Math.min(Date.parse(change.changed_at) + (now - Date.parse(clientNow)), now);
    const key = k(change.table, change.id);
    const cur = this.rows.get(key);

    if (change.op === 'delete') {
      const rev = ++this.rev;
      if (cur && !cur.deleted && cur.changedAt <= changedAt) {
        Object.assign(cur, { rev, changedAt, deleted: true });
        return { ...base, result: 'applied', rev };
      }
      if (!cur || cur.deleted) return { ...base, result: 'applied', current: cur ? this.state(cur) : null };
      return { ...base, result: 'stale', current: this.state(cur) };
    }

    if (!change.row) {
      return {
        ...base,
        result: 'rejected',
        error: { code: 'invalid_row', message: `${change.op} needs a row` },
      };
    }
    const parsed = this.parse(change.table, change.row, change.id);
    if (!parsed.data) return { ...base, result: 'rejected', error: parsed.error };
    const rev = ++this.rev;
    if (!cur) {
      this.rows.set(key, {
        table: change.table,
        id: change.id,
        row: parsed.data,
        rev,
        changedAt,
        deleted: false,
      });
      return { ...base, result: 'applied', rev };
    }
    const mayReplace =
      change.op === 'insert' ? cur.changedAt <= changedAt : !cur.deleted && cur.changedAt <= changedAt;
    if (mayReplace) {
      // Only the columns sent: ones an older app doesn't know keep their values.
      Object.assign(cur, { row: { ...cur.row, ...parsed.data }, rev, changedAt, deleted: false });
      return { ...base, result: 'applied', rev };
    }
    return { ...base, result: 'stale', current: this.state(cur) };
  }

  pull(since: number, limit: number): SyncPullResponse<FitnessTable> {
    this.calls.pull++;
    if (since > this.rev) {
      throw new SyncHttpError(
        409,
        'cursor_ahead',
        'This server is behind the app; sync again from the start',
      );
    }
    const all = [...this.rows.values()].filter((r) => r.rev > since).sort((a, b) => a.rev - b.rev);
    const changes = all.slice(0, limit).map((r) => this.state(r));
    const hasMore = all.length > limit;
    return FITNESS_SYNC.wire.pullResponse.parse({
      changes,
      next: hasMore ? changes.at(-1)!.rev : this.rev,
      has_more: hasMore,
      server_now: this.iso(),
    }) as SyncPullResponse<FitnessTable>;
  }

  bootstrap(rawBody: SyncBootstrapBody<FitnessTable>): SyncBootstrapResponse {
    this.calls.bootstrap++;
    const body = FITNESS_SYNC.wire.bootstrapBody.parse(rawBody) as SyncBootstrapBody<FitnessTable>;
    this.checkSchema(body.schema_version);
    const now = this.now();
    let inserted = 0;
    let skipped = 0;
    const rejected: SyncBootstrapResponse['rejected'] = [];
    for (const [index, item] of body.rows.entries()) {
      const parsed = this.parse(item.table, item.row);
      if (!parsed.data) {
        rejected.push({ index, ...parsed.error });
        continue;
      }
      const key = k(item.table, String(parsed.data.id));
      if (this.rows.has(key)) {
        skipped++;
        continue;
      }
      this.rows.set(key, {
        table: item.table,
        id: String(parsed.data.id),
        row: parsed.data,
        rev: ++this.rev,
        changedAt: now,
        deleted: false,
      });
      inserted++;
    }
    return syncBootstrapResponse.parse({
      inserted,
      skipped,
      rejected,
      rev: this.rev,
      server_now: this.iso(),
    });
  }

  /** The live rows, as `table/id → row`. */
  snapshot(): Record<string, Record<string, unknown>> {
    return Object.fromEntries(
      [...this.rows.entries()]
        .filter(([, r]) => !r.deleted)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, r]) => [key, r.row]),
    );
  }

  /** A copy of the server's state, to restore later (a backup). */
  backup() {
    return { rev: this.rev, rows: structuredClone(this.rows), receipts: new Map(this.receipts) };
  }

  restore(b: ReturnType<FakeServer['backup']>) {
    this.rev = b.rev;
    this.rows = structuredClone(b.rows);
    this.receipts = new Map(b.receipts);
  }
}

/** What a device's connection does to the next request. */
export type Fault = 'ok' | 'offline' | 'lost-reply' | 'server-error';

/**
 * A device's view of the fake server. `fault()` decides each request's fate:
 * `offline` never reaches the server, `lost-reply` is served but the answer
 * never arrives, `server-error` is a 503. `during` runs while a request is in
 * flight (the user editing mid-sync).
 */
export class FakeTransport implements SyncTransport {
  fault: () => Fault = () => 'ok';
  during: (() => Promise<void>) | null = null;

  constructor(public server: FakeServer) {}

  private async serve<T>(handler: () => T): Promise<T> {
    // A copy each way, like JSON over HTTP.
    const fate = this.fault();
    if (fate === 'offline') throw new SyncNetworkError('offline');
    if (fate === 'server-error') throw new SyncHttpError(503, 'unavailable', 'Service unavailable');
    const result = JSON.parse(JSON.stringify(handler())) as T;
    if (this.during) await this.during();
    if (fate === 'lost-reply') throw new SyncNetworkError('connection dropped');
    return result;
  }

  status() {
    return this.serve(() => this.server.status());
  }
  push(body: SyncPushBody<FitnessTable>) {
    return this.serve(() => this.server.push(JSON.parse(JSON.stringify(body))));
  }
  pull(since: number, limit: number) {
    return this.serve(() => this.server.pull(since, limit));
  }
  bootstrap(body: SyncBootstrapBody<FitnessTable>) {
    return this.serve(() => this.server.bootstrap(JSON.parse(JSON.stringify(body))));
  }
}
