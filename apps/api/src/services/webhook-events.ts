import { randomUUID } from 'node:crypto';
import type { WebhookEventType } from '@macrotracker/shared';
import { and, eq } from 'drizzle-orm';
import type { Db, Tx } from '../db/client.js';
import * as s from '../db/schema.js';

/**
 * Webhook event detection at the sync write layer. Every write to a synced
 * table goes through `SyncService` (phone pushes, the web app, MCP), so
 * detecting there covers every path once. The event row is inserted in the
 * same transaction as the change: it commits with the data or not at all
 * (an outbox). The worker (services/webhooks.ts) builds the body later.
 *
 * Not detected: bootstraps (an app's first upload of what it already had)
 * and imports (Hevy, Strong, FitNotes, weigh-in imports), which write old
 * history and would otherwise send a burst of stale events; tombstones.
 */

/**
 * Databases (one per app) on a server with WEBHOOKS_ENABLED=false: their
 * writes record no events, so nothing piles up to be sent when webhooks are
 * turned back on. Keyed by the app's `Db`, not a global, so apps with
 * different settings can share a process (tests).
 */
const disabled = new WeakSet<Db>();

/** Turns event detection off (or back on) for writes through `db`. */
export function setWebhookEvents(db: Db, enabled: boolean): void {
  if (enabled) disabled.delete(db);
  else disabled.add(db);
}

export function webhookEventsEnabled(db: Db): boolean {
  return !disabled.has(db);
}

/** The synced tables events come from, and the event types each can raise. */
const SOURCES: Record<string, { types: readonly WebhookEventType[]; event: WebhookEventType }> = {
  // pr.set comes from a finished workout: the worker works out its records.
  fit_workouts: { types: ['workout.finished', 'pr.set'], event: 'workout.finished' },
  weight_entries: { types: ['weight.logged'], event: 'weight.logged' },
};

type Prior =
  | { table: 'fit_workouts'; deleted: boolean; endedAt: string | null }
  | { table: 'weight_entries'; deleted: boolean; weightKg: number; localDate: string }
  | null;

/**
 * One push's event detection. `open` returns null (and costs one query at
 * most) unless the account has an active hook for an event the push's
 * tables can raise.
 */
export class EventWatch {
  private readonly found = new Map<string, { type: WebhookEventType; subjectId: string }>();

  private constructor(private readonly tables: ReadonlySet<string>) {}

  static async open(tx: Tx, userId: string, tables: Iterable<string>): Promise<EventWatch | null> {
    const touched = [...new Set(tables)].filter((t) => t in SOURCES);
    if (touched.length === 0) return null;
    const hooks = await tx
      .select({ events: s.webhooks.events })
      .from(s.webhooks)
      .where(and(eq(s.webhooks.userId, userId), eq(s.webhooks.active, true)));
    const wanted = new Set(hooks.flatMap((h) => h.events));
    const watched = touched.filter((t) => SOURCES[t]!.types.some((e) => wanted.has(e)));
    return watched.length === 0 ? null : new EventWatch(new Set(watched));
  }

  watches(table: string): boolean {
    return this.tables.has(table);
  }

  /** The row as stored before the change (read before writing it). */
  async prior(tx: Tx, table: string, userId: string, id: string): Promise<Prior> {
    if (table === 'fit_workouts') {
      const w = s.fitWorkouts;
      const [row] = await tx
        .select({ deletedAt: w.deletedAt, endedAt: w.endedAt })
        .from(w)
        .where(and(eq(w.userId, userId), eq(w.id, id)));
      return row ? { table, deleted: row.deletedAt != null, endedAt: row.endedAt } : null;
    }
    const w = s.weightEntries;
    const [row] = await tx
      .select({ deletedAt: w.deletedAt, weightKg: w.weightKg, localDate: w.localDate })
      .from(w)
      .where(and(eq(w.userId, userId), eq(w.id, id)));
    return row
      ? {
          table: 'weight_entries',
          deleted: row.deletedAt != null,
          weightKg: row.weightKg,
          localDate: row.localDate,
        }
      : null;
  }

  /**
   * An insert or update was applied: `values` are the Drizzle values written
   * (only the columns the client sent). Records the event it raises, if any.
   */
  applied(table: string, id: string, prior: Prior, values: Record<string, unknown>): void {
    const type = raised(table, prior, values);
    if (type) this.found.set(`${type}\0${id}`, { type, subjectId: id });
  }

  /** Writes the events, in the change's transaction. */
  async flush(tx: Tx, userId: string, now: Date): Promise<void> {
    if (this.found.size === 0) return;
    await tx
      .insert(s.webhookEvents)
      .values(
        [...this.found.values()].map((e) => ({
          id: randomUUID(),
          userId,
          type: e.type,
          subjectId: e.subjectId,
          createdAt: now,
        })),
      )
      // A finish already waiting to be built covers this one (webhook_events_workout_pending).
      .onConflictDoNothing();
    this.found.clear();
  }
}

/** The event an applied insert or update raises, given the row before it. */
export function raised(
  table: string,
  prior: Prior,
  values: Record<string, unknown>,
): WebhookEventType | null {
  const live = prior !== null && !prior.deleted;
  if (table === 'fit_workouts') {
    const before = live && prior.table === 'fit_workouts' ? prior.endedAt : null;
    const after = 'endedAt' in values ? values.endedAt : before;
    return after != null && before == null ? SOURCES.fit_workouts!.event : null;
  }
  if (table === 'weight_entries') {
    if (!live || prior.table !== 'weight_entries') return 'weight.logged';
    const changed =
      ('weightKg' in values && values.weightKg !== prior.weightKg) ||
      ('localDate' in values && values.localDate !== prior.localDate);
    return changed ? 'weight.logged' : null;
  }
  return null;
}
