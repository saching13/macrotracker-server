// FitNotes' CSV export, one row per set:
//   Date,Exercise,Category,Weight (kgs),Reps,Distance,Distance Unit,Time,Comment
// (`Weight (lbs)` for imperial). FitNotes has no workouts as such, only days,
// and no start times: each date becomes one workout ("FitNotes"), starting
// at noon local time with no end. The category (Chest, Back, …) suggests a
// primary muscle for exercises that end up custom.
import type { MuscleGroup } from '@macrotracker/shared';
import {
  ExerciseSet,
  csvRecords,
  importId,
  int,
  parseDuration,
  parseTime,
  qty,
  text,
  title,
  toMeters,
  warn,
  type ImportData,
  type SrcWorkout,
} from './common.js';
import { notThisFormat } from './hevy.js';
import { toKg } from './strong.js';

const CATEGORIES: Record<string, MuscleGroup> = {
  abs: 'abdominals',
  back: 'upper_back',
  biceps: 'biceps',
  cardio: 'cardio',
  chest: 'chest',
  legs: 'quadriceps',
  shoulders: 'shoulders',
  triceps: 'triceps',
  forearms: 'forearms',
  glutes: 'glutes',
  calves: 'calves',
};

export function fromFitNotes(csv: string, timeZone: string): ImportData {
  const data: ImportData = {
    source: 'fitnotes',
    exercises: [],
    folders: [],
    routines: [],
    workouts: [],
    body: [],
    warnings: [],
  };
  const { header, rows } = csvRecords(csv);
  for (const need of ['date', 'exercise']) {
    if (!header.includes(need)) throw notThisFormat('a FitNotes CSV export', need);
  }
  const weightColumn = header.find((h) => h.startsWith('weight'));
  const weightUnit = weightColumn && /lb/.test(weightColumn) ? 'lb' : 'kg';
  const exercises = new ExerciseSet('fitnotes');
  const workouts = new Map<string, SrcWorkout>();
  const blocks = new Map<string, SrcWorkout['exercises'][number]>();

  for (const [n, r] of rows.entries()) {
    const line = n + 2;
    const date = (r.date ?? '').trim();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? parseTime(`${date} 12:00`, timeZone) : null;
    if (!day) {
      warn(data, `line ${line}: date "${date.slice(0, 40)}" isn't a date; skipped`);
      continue;
    }
    let w = workouts.get(date);
    if (!w) {
      w = {
        id: importId('fitnotes', 'workout', date),
        title: 'FitNotes',
        notes: null,
        started_at: day.at.toISOString(),
        ended_at: null,
        local_date: date,
        routine_id: null,
        exercises: [],
      };
      workouts.set(date, w);
    }
    const exName = title(r.exercise, 'Exercise');
    const blockKey = `${date}|${exName}`;
    let block = blocks.get(blockKey);
    if (!block) {
      const muscle = CATEGORIES[(r.category ?? '').trim().toLowerCase()];
      block = {
        id: importId('fitnotes', 'exercise', date, exName),
        exercise: exercises.byTitle(exName, muscle ? { primary_muscle: muscle } : {}),
        title: exName,
        notes: null,
        superset_group: null,
        sets: [],
      };
      w.exercises.push(block);
      blocks.set(blockKey, block);
    }
    block.notes ??= text(r.comment, 4000);
    const position = block.sets.length;
    const weight = weightColumn ? toKg(r[weightColumn], weightUnit) : null;
    const reps = int(r.reps, 10_000);
    const distance = toMeters(data, line, r.distance, r['distance unit'] || 'km');
    const time = parseDuration(r.time ?? '');
    block.sets.push({
      id: importId('fitnotes', 'set', date, exName, position),
      type: 'normal',
      // FitNotes writes 0 for columns an exercise doesn't use.
      weight_kg: weight === 0 && !reps ? null : weight,
      reps: reps === 0 && (distance || time) ? null : reps,
      distance_m: distance || null,
      duration_s: time ? qty(time) : null,
      rpe: null,
      rir: null,
      custom_metric: null,
    });
  }
  data.workouts = [...workouts.values()];
  data.exercises = exercises.finish(data.workouts);
  return data;
}
