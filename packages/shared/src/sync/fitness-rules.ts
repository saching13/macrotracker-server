/*
 * The fitness domain's rules beyond the row schemas: what the server refuses
 * (`invalid_row`) in push and bootstrap, and what the app checks before it
 * writes locally, so an edit the server would refuse never reaches the outbox.
 * One definition for both (apps/api/src/services/sync.ts FITNESS_DOMAIN,
 * apps/mobile/src/sync/sqlite-store.ts).
 *
 * Runs on the raw input (before or after the row schema), so it only judges
 * fields of the expected types and leaves the rest to the schema.
 */

const ordered = (lo: unknown, hi: unknown) => typeof lo !== 'number' || typeof hi !== 'number' || lo <= hi;

/** Why the server would refuse this fitness row, or null if the domain rules allow it. */
export function fitnessRowRule(table: string, row: Record<string, unknown>): string | null {
  if (table === 'fit_routine_sets' && !ordered(row.reps_min, row.reps_max)) {
    return 'reps_min is more than reps_max';
  }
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
  if (table === 'fit_gyms' && Array.isArray(row.machines)) {
    const machines = row.machines as { id?: unknown; name?: unknown; stack?: unknown; range?: unknown }[];
    const ids = machines.map((m) => m?.id).filter((x) => typeof x === 'string');
    if (new Set(ids).size !== ids.length) return 'machine ids repeat';
    const empty = machines.find(
      (m) =>
        m && Array.isArray(m.stack) && m.stack.length === 0 && (m.range === null || m.range === undefined),
    );
    if (empty)
      return `machine ${typeof empty.name === 'string' ? `"${empty.name}" ` : ''}has no stack or range`;
  }
  return null;
}
