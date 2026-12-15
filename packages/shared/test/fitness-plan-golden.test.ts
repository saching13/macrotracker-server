import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { displayToKg } from '../src/units.js';
import {
  formatLoad,
  nextSession,
  plateLoad,
  progressionTargets,
  type Equipment,
  type Gym,
  type LoadPolicy,
  type PlannedSet,
  type ProgressionPrefs,
  type ProgressionWorkout,
  type ScheduleInput,
  type SetType,
  type WeightUnit,
} from '../src/fitness/index.js';
import type { Progression } from '../src/sync/fitness-rows.js';

/**
 * Golden outputs of the progression engine (progression.ts), the schedule
 * (schedule.ts) and plate math (plates.ts) for hand-made cases
 * (fixtures/fitness/{progression,schedule,plates}/input.json). They pin the behavior the server, web and mobile apps share.
 * After a deliberate change, regenerate with `make golden-fitness` and review
 * the diff of each expected.json in the same commit.
 */
const fixtures = new URL('../../../fixtures/fitness/', import.meta.url);
const load = <T>(path: string) => JSON.parse(readFileSync(new URL(path, fixtures), 'utf8')) as T;

interface ShortSet {
  t?: SetType;
  w?: number;
  r?: number;
  d?: number;
  tw?: number;
  tr?: number;
}
interface ShortPlan {
  t?: SetType;
  min?: number;
  max?: number;
  w?: number;
  d?: number;
}

const progression = load<{
  prefs: Record<string, ProgressionPrefs>;
  rules: Record<string, Progression>;
  plans: Record<string, ShortPlan[]>;
  cases: {
    name: string;
    rule: string | null;
    prefs?: string;
    equipment?: Equipment;
    plan: string;
    live?: boolean;
    sessions: ShortSet[][];
  }[];
}>('progression/input.json');

const day = (i: number) => new Date(Date.UTC(2026, 10, 1 + i, 17)).toISOString();

function workouts(sessions: ShortSet[][], live: boolean): ProgressionWorkout[] {
  const out: ProgressionWorkout[] = sessions.map((sets, i) => ({
    id: `w${i}`,
    started_at: day(i),
    ended_at: day(i).replace('T17', 'T18'),
    exercises: [
      // Another exercise in the same workout, which must not count.
      {
        exercise_id: 'other',
        position: 0,
        sets: [{ type: 'normal', position: 0, weight_kg: 1, reps: 1, duration_s: null, distance_m: null }],
      },
      {
        exercise_id: 'x',
        position: 1,
        sets: sets.map((s, j) => ({
          type: s.t ?? 'normal',
          position: j,
          weight_kg: s.w ?? null,
          reps: s.r ?? null,
          duration_s: s.d ?? null,
          distance_m: null,
          target_weight_kg: s.tw ?? null,
          target_reps: s.tr ?? null,
        })),
      },
    ],
  }));
  if (live) {
    out.push({
      id: 'live',
      started_at: day(sessions.length),
      ended_at: null,
      exercises: [
        {
          exercise_id: 'x',
          position: 0,
          sets: [
            { type: 'normal', position: 0, weight_kg: 500, reps: 1, duration_s: null, distance_m: null },
          ],
        },
      ],
    });
  }
  // The engine takes any order.
  return out.reverse();
}

const plan = (sets: ShortPlan[]): PlannedSet[] =>
  sets.map((s) => ({
    type: s.t ?? 'normal',
    reps_min: s.min ?? null,
    reps_max: s.max ?? null,
    weight_kg: s.w ?? null,
    duration_s: s.d ?? null,
  }));

const progressionActual = Object.fromEntries(
  progression.cases.map((c) => [
    c.name,
    progressionTargets({
      routineExercise: { exercise_id: 'x', progression: c.rule ? progression.rules[c.rule]! : null },
      routineSets: plan(progression.plans[c.plan]!),
      history: workouts(c.sessions, c.live ?? false),
      prefs: progression.prefs[c.prefs ?? 'kg']!,
      equipment: c.equipment ?? null,
    }),
  ]),
);

const schedule = load<{
  schedules: Record<string, NonNullable<ScheduleInput['schedule']>>;
  cases: (Omit<ScheduleInput, 'schedule' | 'moves' | 'workouts'> & {
    name: string;
    schedule: string | null;
    moves?: ScheduleInput['moves'];
    workouts?: ScheduleInput['workouts'];
  })[];
}>('schedule/input.json');

const scheduleActual = Object.fromEntries(
  schedule.cases.map((c) => [
    c.name,
    nextSession({
      schedule: c.schedule ? schedule.schedules[c.schedule]! : null,
      moves: c.moves ?? [],
      workouts: c.workouts ?? [],
      today: c.today,
    }),
  ]),
);

const plates = load<{
  gyms: Record<string, Gym>;
  cases: {
    name: string;
    gym: string;
    weight: number;
    unit: WeightUnit;
    equipment: Equipment;
    exercise_id?: string;
    policy?: LoadPolicy;
  }[];
}>('plates/input.json');

const platesActual = Object.fromEntries(
  plates.cases.map((c) => {
    const load = plateLoad(plates.gyms[c.gym]!, {
      weight_kg: displayToKg(c.weight, c.unit),
      equipment: c.equipment,
      exercise_id: c.exercise_id ?? null,
      ...(c.policy ? { policy: c.policy } : {}),
    });
    // weight_kg rounded so a units.ts float change doesn't churn every case.
    return [
      c.name,
      load && { ...load, weight_kg: Number(load.weight_kg.toFixed(6)), text: formatLoad(load) },
    ];
  }),
);

function golden(path: string, actual: unknown) {
  const url = new URL(path, fixtures);
  const plain = JSON.parse(JSON.stringify(actual)) as unknown;
  if (process.env.UPDATE_GOLDEN === '1') writeFileSync(url, JSON.stringify(plain, null, 2) + '\n');
  expect(plain).toEqual(JSON.parse(readFileSync(url, 'utf8')));
}

describe('fitness planning golden outputs', () => {
  it('progression matches fixtures/fitness/progression/expected.json', () => {
    golden('progression/expected.json', progressionActual);
  });
  it('schedule matches fixtures/fitness/schedule/expected.json', () => {
    golden('schedule/expected.json', scheduleActual);
  });
  it('plate math matches fixtures/fitness/plates/expected.json', () => {
    golden('plates/expected.json', platesActual);
  });
});
