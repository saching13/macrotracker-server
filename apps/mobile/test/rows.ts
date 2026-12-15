import type { FitnessTable } from '@macrotracker/shared';

/** A small seeded PRNG (mulberry32), so a failing seed can be replayed. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(next() * 16).toString(16)).join('');
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    /** A v4-shaped UUID from the seed. */
    uuid: () => `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`,
  };
}

let counter = 0;
const fallbackId = () => `00000000-0000-4000-8000-${(++counter).toString(16).padStart(12, '0')}`;

/** A valid row for each fitness table, as the app writes it (mirrors apps/api/test/fixtures/fitness-rows.ts). */
export function sampleRow(
  table: FitnessTable,
  overrides: Record<string, unknown> = {},
  newId: () => string = fallbackId,
): Record<string, unknown> {
  const id = newId();
  const at = '2026-10-30T07:15:42.123Z';
  const rows: Record<FitnessTable, () => Record<string, unknown>> = {
    fit_exercises: () => ({
      id,
      title: 'Bench Press (Barbell)',
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'chest',
      secondary_muscles: ['triceps', 'shoulders'],
      aliases: ['Flat bench', "Bench, 'comp' grip"],
      notes: null,
      pinned_note: 'Arch, feet planted',
      warmup_scheme: [
        { percent: null, reps: 10 },
        { percent: 50, reps: 5 },
      ],
      source: 'custom',
      catalog_id: 'Barbell_Bench_Press_-_Medium_Grip',
      archived: false,
    }),
    fit_routine_folders: () => ({ id, title: 'Push / Pull / Legs', position: 0 }),
    fit_routines: () => ({ id, folder_id: newId(), title: 'Push A', notes: null, position: 1 }),
    fit_routine_exercises: () => ({
      id,
      routine_id: newId(),
      exercise_id: newId(),
      alternates: [newId()],
      position: 0,
      superset_group: null,
      rest_seconds: 120,
      notes: null,
      progression: { rule: 'double', increment: 5, increment_unit: 'lb', stall_limit: 3, deload_percent: 10 },
    }),
    fit_routine_sets: () => ({
      id,
      routine_exercise_id: newId(),
      position: 0,
      type: 'normal',
      reps_min: 6,
      reps_max: 10,
      weight_kg: 78.1,
      duration_s: null,
      distance_m: null,
      rpe_target: 8.5,
      rir_target: 2,
    }),
    fit_workouts: () => ({
      id,
      routine_id: null,
      schedule_slot: null,
      title: 'Push A',
      notes: 'felt strong',
      started_at: '2026-10-30T06:30:00.000Z',
      ended_at: '2026-10-30T07:35:12.250Z',
      local_date: '2026-10-29',
      gym_id: null,
    }),
    fit_workout_exercises: () => ({
      id,
      workout_id: newId(),
      exercise_id: newId(),
      exercise_title: 'Bench Press (Barbell)',
      substituted_for: null,
      position: 0,
      superset_group: 1,
      notes: null,
    }),
    fit_workout_sets: () => ({
      id,
      workout_exercise_id: newId(),
      position: 0,
      type: 'normal',
      weight_kg: 78.09992676,
      reps: 8,
      duration_s: null,
      distance_m: null,
      rpe: 9.5,
      rir: 1,
      custom_metric: null,
      completed_at: at,
      target_weight_kg: 77.5,
      target_reps: 8,
      target_reason: '+2.5 kg: hit 3×8 last time',
    }),
    fit_body_measurements: () => ({
      id,
      date: '2026-10-30',
      bf_percent: 18.5,
      lean_mass_kg: 61.2,
      neck_cm: 38,
      shoulder_cm: null,
      chest_cm: 101.5,
      left_bicep_cm: 35,
      right_bicep_cm: 35.5,
      left_forearm_cm: null,
      right_forearm_cm: null,
      abdomen_cm: null,
      waist_cm: 82,
      hips_cm: 96,
      left_thigh_cm: null,
      right_thigh_cm: null,
      left_calf_cm: null,
      right_calf_cm: null,
    }),
    fit_progress_photos: () => ({
      id,
      date: '2026-10-30',
      pose: 'front',
      blob_sha256: 'a'.repeat(64),
      width: 1080,
      height: 1440,
      content_type: 'image/jpeg',
      note: null,
    }),
    fit_schedule: () => ({
      id,
      mode: 'weekly',
      week_start: 'mon',
      slots: [
        { slot: 1, routine_id: newId() },
        { slot: 3, routine_id: null },
      ],
      active: true,
    }),
    fit_schedule_moves: () => ({ id, from_date: '2026-11-02', to_date: '2026-11-03' }),
    fit_settings: () => ({
      id: 'me',
      modules: { cardio: true, photos: false },
      unit_weight: 'lb',
      unit_distance: 'mi',
      unit_length: 'in',
      weight_step: 5,
      weight_step_unit: 'lb',
      warmup_scheme: null,
      goal_weight_min_kg: 75,
      goal_weight_max_kg: 80,
      default_rest_seconds: 90,
      active_gym_id: null,
    }),
    fit_gyms: () => ({
      id,
      name: 'Garage',
      unit: 'lb',
      bars: [{ name: 'Olympic bar', weight: 45, exercise_ids: [] }],
      plates: [
        { weight: 45, unit: 'lb', count: 6 },
        { weight: 1.25, unit: 'kg', count: 2 },
      ],
      dumbbells: [{ min: 5, max: 50, step: 5 }],
      kettlebells: [35],
      machines: [
        {
          id: newId(),
          name: 'Cable',
          stack: [],
          range: { min: 10, max: 200, step: 10 },
          add_ons: [2.5],
          exercise_ids: [],
        },
      ],
      notes: null,
    }),
  };
  return { ...rows[table](), ...overrides };
}
