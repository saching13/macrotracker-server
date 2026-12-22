import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect } from '@playwright/test';
import { type Account, daysAgo, newAccount } from './account';

/**
 * An account with something on every fitness page: folders, a schedule with a
 * moved session, workouts with records and a superset over five weeks,
 * measurements, and an active gym. In pounds and miles, the units with the longest numbers.
 */
export async function fitnessAccount(request: APIRequestContext) {
  const account: Account = await newAccount(request);
  const call = async (method: string, path: string, data: unknown) => {
    const res = await request.fetch(path, { method, headers: account.headers, data });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  };
  await call('PATCH', '/fitness/v1/settings', { unit_weight: 'lb', unit_distance: 'mi' });
  const bench = 'Barbell_Bench_Press_-_Medium_Grip';
  const row = randomUUID();
  const run = randomUUID();
  await call('POST', '/fitness/v1/exercises', {
    id: row,
    title: 'Single-Arm Chest-Supported Dumbbell Row',
    type: 'weight_reps',
    equipment: 'dumbbell',
    primary_muscle: 'lats',
  });
  await call('POST', '/fitness/v1/exercises', {
    id: run,
    title: 'Treadmill Run',
    type: 'distance_duration',
    equipment: 'machine',
    primary_muscle: 'cardio',
  });
  for (const [ago, cm] of [
    [40, 33.5],
    [12, 34.1],
    [1, 34.9],
  ] as const) {
    await call('PUT', `/fitness/v1/body-measurements/${daysAgo(ago)}`, {
      bf_percent: 17.5,
      left_bicep_cm: cm,
      waist_cm: 84.2,
    });
  }
  const gym = randomUUID();
  await call('POST', '/fitness/v1/gyms', {
    id: gym,
    name: 'Downtown Barbell Club',
    unit: 'lb',
    bars: [
      { name: 'Barbell', weight: 45 },
      { name: 'Trap Bar', weight: 55, exercise_ids: [row] },
    ],
    plates: [
      { weight: 45, unit: 'lb', count: 8 },
      { weight: 2.5, unit: 'lb', count: 2 },
    ],
    dumbbells: [{ min: 5, max: 100, step: 5 }],
    machines: [
      {
        id: randomUUID(),
        name: 'Lat Pulldown',
        stack: [],
        range: { min: 10, max: 200, step: 10 },
        add_ons: [5],
      },
    ],
    active: true,
  });
  const folders = [randomUUID(), randomUUID()];
  await call('POST', '/fitness/v1/routine-folders', { id: folders[0], title: 'Upper / Lower' });
  await call('POST', '/fitness/v1/routine-folders', { id: folders[1], title: 'Travel' });
  const routines = [randomUUID(), randomUUID(), randomUUID()];
  for (const [i, title] of ['Upper A', 'Lower and Conditioning', 'Hotel Gym'].entries()) {
    await call('POST', '/fitness/v1/routines', {
      id: routines[i],
      title,
      folder_id: i < 2 ? folders[0] : null,
      exercises: [
        {
          exercise_id: bench,
          alternates: [row],
          superset_group: 0,
          rest_seconds: 150,
          progression: {
            rule: 'double',
            increment: 5,
            increment_unit: 'lb',
            stall_limit: 3,
            deload_percent: 10,
          },
          sets: [
            { type: 'warmup', reps_min: 10, reps_max: 10, weight_kg: 20 },
            { type: 'normal', reps_min: 8, reps_max: 12, weight_kg: 102.5, rpe_target: 8.5 },
          ],
        },
        { exercise_id: row, superset_group: 0, sets: [{ type: 'normal', reps_min: 8, reps_max: 12 }] },
        { exercise_id: run, sets: [{ type: 'normal', distance_m: 5000, duration_s: 1500 }] },
      ],
    });
  }
  await call('PUT', '/fitness/v1/schedule', {
    mode: 'weekly',
    week_start: 'mon',
    slots: [1, 2, 3, 4, 5, 6, 7].map((slot) => ({ slot, routine_id: routines[slot % 2] })),
  });
  await call('POST', '/fitness/v1/schedule/moves', {
    id: randomUUID(),
    from_date: daysAgo(6),
    to_date: daysAgo(5),
  });
  const workouts: string[] = [];
  for (const ago of [36, 29, 22, 15, 9, 8, 4, 2, 1]) {
    const id = randomUUID();
    workouts.push(id);
    const start = new Date(`${daysAgo(ago)}T18:02:00`);
    await call('POST', '/fitness/v1/workouts', {
      id,
      title: 'Lower and Conditioning',
      routine_id: routines[1],
      local_date: daysAgo(ago),
      started_at: start.toISOString(),
      ended_at: new Date(start.getTime() + 3_840_000).toISOString(),
      notes: ago === 1 ? 'Slept well. Bench moved fast.' : null,
      gym_id: gym,
      exercises: [
        {
          exercise_id: bench,
          superset_group: 0,
          notes: 'Pause at the chest',
          sets: [
            { type: 'warmup', weight_kg: 20, reps: 10 },
            { type: 'normal', weight_kg: 143 - ago, reps: 8, rpe: 8.5, rir: 1 },
            { type: 'dropset', weight_kg: 100, reps: 12 },
          ],
        },
        { exercise_id: row, superset_group: 0, sets: [{ type: 'normal', weight_kg: 40, reps: 10 }] },
        { exercise_id: run, sets: [{ type: 'normal', distance_m: 5000, duration_s: 1500 }] },
      ],
    });
  }
  return { ...account, bench, gym, routines, folders, workout: workouts.at(-1)! };
}
