import type { LocalWrite, SqliteStore, SyncDb } from '@macrotracker/mobile-core/sync';
import { addDays, plan, type SyncRow, type SyncTable } from '@macrotracker/shared';
import { MacroData } from '../src/data/macro-data';
import { sync_state } from '../src/db/schema';
import { localDate } from '../src/time';

/*
 * Accounts with a plan, for tests: rows as the app writes them, with fixed
 * ids (`goal-1`, `program-1`, `weight-<date>`, `log-<date>`), so a test can
 * name one.
 */

/** Null leaves something out. */
export interface PlanSeed {
  /** The last day of the history; the data's own today when left out. */
  today?: string;
  /** Whether the first full sync is done. Yes unless said. */
  synced?: boolean;
  profile?: Partial<plan.ProfileRow> | null;
  goal?: Partial<plan.GoalRow> | null;
  program?: Partial<plan.ProgramRow> | null;
  /** How many days of diary and weigh-ins there are, today included: 30. */
  days?: number;
  /** By date, in place of a weigh-in each day from 82 kg slowly down. */
  weights?: Readonly<Record<string, number>> | null;
  /** By date, in place of about 2,100 kcal each day. */
  intakes?: Readonly<Record<string, number>> | null;
  /**
   * The day the targets are from: seven rows, worked out as of that day.
   * A week before today when left out, so a check-in on Mondays (the default) is due.
   */
  targets?: string | null;
}

const STARTED = '2026-01-01T08:00:00.000Z';

export const profileRow = (more: Partial<plan.ProfileRow> = {}): plan.ProfileRow => ({
  id: 'me',
  sex: 'male',
  birth_date: '1988-12-15',
  height_cm: 178,
  activity_seed: 'moderately_active',
  unit_mass: 'kg',
  unit_energy: 'kcal',
  created_at: STARTED,
  ...more,
});

export const goalRow = (more: Partial<plan.GoalRow> = {}): plan.GoalRow => ({
  id: 'goal-1',
  goal_type: 'lose',
  start_date: '2026-01-01',
  start_weight_kg: 84,
  target_weight_kg: 74,
  rate_value: 0.5,
  rate_unit: 'mass_per_week',
  status: 'active',
  created_at: STARTED,
  ended_at: null,
  ...more,
});

export const programRow = (more: Partial<plan.ProgramRow> = {}): plan.ProgramRow => ({
  id: 'program-1',
  goal_type: 'lose',
  rate_value: 0.5,
  rate_unit: 'mass_per_week',
  diet_style: 'balanced',
  protein_policy: 'g_per_kg_bodyweight',
  custom_protein_pct: null,
  custom_carb_pct: null,
  custom_fat_pct: null,
  program_style: 'coached',
  macro_style: 'balanced',
  protein_level: 'moderate',
  day_plan: null,
  calorie_floor: 'standard',
  training: 'none',
  goal_id: 'goal-1',
  started_at: STARTED,
  active: 1,
  ...more,
});

export const weightRow = (date: string, kg: number, more: Partial<plan.WeightRow> = {}): plan.WeightRow => ({
  id: `weight-${date}`,
  local_date: date,
  weight_kg: kg,
  source: 'manual',
  health_uuid: null,
  created_at: `${date}T07:00:00.000Z`,
  ...more,
});

/** A quick add that is the whole day's food. */
export const intakeRow = (
  date: string,
  kcal: number,
  more: Partial<SyncRow<'log_entries'>> = {},
): SyncRow<'log_entries'> => ({
  id: `log-${date}`,
  local_date: date,
  meal: 'lunch',
  food_id: null,
  recipe_id: null,
  quantity: 1,
  kcal,
  protein_g: (kcal * 0.3) / 4,
  carb_g: (kcal * 0.4) / 4,
  fat_g: (kcal * 0.3) / 9,
  health_uuid: null,
  created_at: `${date}T12:30:00.000Z`,
  logged_time: '12:30',
  serving_label: null,
  serving_amount: null,
  ...more,
});

export const upsertAll = <T extends SyncTable>(
  table: T,
  rows: readonly SyncRow<T>[],
): LocalWrite<SyncTable>[] => rows.map((row) => ({ table, op: 'upsert', row }));

/** The rows of `seed`, with no database. */
export function planSeed(today: string, seed: PlanSeed = {}) {
  const days = Array.from({ length: seed.days ?? 30 }, (_, i) => addDays(today, i + 1 - (seed.days ?? 30)));
  const byDate = (value: (i: number) => number) => Object.fromEntries(days.map((d, i) => [d, value(i)]));
  const weights =
    seed.weights === null ? {} : (seed.weights ?? byDate((i) => 82 - i * 0.06 + ((i % 3) - 1) * 0.3));
  const intakes = seed.intakes === null ? {} : (seed.intakes ?? byDate((i) => 2100 + ((i % 5) - 2) * 80));
  const profile = seed.profile === null ? null : profileRow(seed.profile);
  const goals = seed.goal === null ? [] : [goalRow(seed.goal)];
  const programs = seed.program === null ? [] : [programRow(seed.program)];
  const from = seed.targets === undefined ? addDays(today, -7) : seed.targets;
  const rows = { profile, goals, programs, latestTargets: null, weights, intakes, checkInDow: 0 };
  const targets =
    from === null
      ? []
      : plan.issueTargets(
          { ...rows, partialDays: new Set() },
          { today: from, now: `${from}T09:00:00.000Z` },
          'check_in',
        );
  return { profile, goals, programs, weights, intakes, targets };
}

/** As the sync engine does at the end of a full sync. The data's hooks follow at once. */
export function markSynced(data: Pick<MacroData, 'db' | 'changed'>, at = '2026-12-01T00:00:00.000Z'): void {
  data.db
    .insert(sync_state)
    .values({ id: 1, last_synced_at: at })
    .onConflictDoUpdate({ target: sync_state.id, set: { last_synced_at: at } })
    .run();
  data.changed(['sync_state']);
}

/** Writes an account with a goal, a program, 30 days of diary and weigh-ins, and targets a week old. */
export async function seedPlan(
  data: Pick<MacroData, 'db' | 'changed' | 'write' | 'now'>,
  seed: PlanSeed = {},
) {
  const rows = planSeed(seed.today ?? localDate(data.now()), seed);
  await data.write([
    ...upsertAll('user_profile', rows.profile ? [rows.profile] : []),
    ...upsertAll('goals', rows.goals),
    ...upsertAll('programs', rows.programs),
    ...upsertAll('targets', rows.targets),
    ...upsertAll(
      'weight_entries',
      Object.entries(rows.weights).map(([d, kg]) => weightRow(d, kg)),
    ),
    ...upsertAll(
      'log_entries',
      Object.entries(rows.intakes).map(([d, kcal]) => intakeRow(d, kcal)),
    ),
  ]);
  if (seed.synced ?? true) markSynced(data);
  return rows;
}

/**
 * The data layer beside the app's own, over the same database, for a test of
 * screens to seed or read with. The app's hooks follow only what's written
 * through its own; seed before rendering.
 */
export const dataOver = (
  db: SyncDb,
  store: SqliteStore<SyncTable>,
  { accountId, now }: { accountId?: string; now?: () => Date } = {},
): MacroData =>
  new MacroData({
    db,
    store,
    uuid: () => crypto.randomUUID(),
    write: (w, also) => store.write(w, { accountId, also }),
    now,
  });
