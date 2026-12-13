// Strong's CSV export, one row per set. Two layouts are in the wild:
//   Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE
//   Date;Workout Name;Exercise Name;Set Order;Weight;Weight Unit;Reps;RPE;Distance;Distance Unit;Seconds;Notes;Workout Notes;Workout Duration
// Columns are found by name, so either works (and the order doesn't matter).
// Dates are local wall-clock times. Without a `Weight Unit` / `Distance Unit`
// column, weights and distances are in the app's unit, which the request says.
import type { SetType } from '@macrotracker/shared';
import {
  ExerciseSet,
  LB_KG,
  MI_M,
  csvRecords,
  importId,
  int,
  num,
  parseDuration,
  parseTime,
  qty,
  rpe,
  text,
  title,
  warn,
  type ImportData,
  type SrcWorkout,
} from './common.js';
import { notThisFormat } from './hevy.js';

export interface UnitOptions {
  weightUnit: 'kg' | 'lb';
  distanceUnit: 'km' | 'mi' | 'm';
}

const STRONG_SET_TYPES: Record<string, SetType> = { w: 'warmup', d: 'dropset', f: 'failure' };

export const toKg = (v: unknown, unit: string) => {
  const n = num(v);
  if (n === null) return null;
  return qty(/^lb/i.test(unit) ? n * LB_KG : n);
};

export const toMeters = (v: unknown, unit: string) => {
  const n = num(v);
  if (n === null) return null;
  const u = unit.toLowerCase();
  return qty(u.startsWith('mi') ? n * MI_M : u === 'm' || u.startsWith('meter') ? n : n * 1000);
};

export function fromStrong(csv: string, timeZone: string, units: UnitOptions): ImportData {
  const data: ImportData = {
    source: 'strong',
    exercises: [],
    folders: [],
    routines: [],
    workouts: [],
    body: [],
    warnings: [],
  };
  const { header, rows } = csvRecords(csv);
  for (const need of ['date', 'workout name', 'exercise name']) {
    if (!header.includes(need)) throw notThisFormat('a Strong CSV export', need);
  }
  const exercises = new ExerciseSet('strong');
  const workouts = new Map<string, SrcWorkout>();
  const last = new Map<string, { name: string; block: SrcWorkout['exercises'][number] }>();
  const occurrences = new Map<string, number>();

  for (const [n, r] of rows.entries()) {
    const line = n + 2;
    const order = (r['set order'] ?? '').trim();
    // Rest timer rows carry the rest, not a set.
    if (/rest/i.test(order)) continue;
    const stamp = (r.date ?? '').trim();
    const start = parseTime(stamp, timeZone);
    if (!start) {
      warn(data, `line ${line}: date "${stamp.slice(0, 40)}" isn't a time; skipped`);
      continue;
    }
    const wTitle = title(r['workout name'], 'Workout');
    const wKey = `${stamp}|${wTitle}`;
    let w = workouts.get(wKey);
    if (!w) {
      const seconds = parseDuration(r.duration ?? r['workout duration'] ?? '');
      w = {
        id: importId('strong', 'workout', stamp, wTitle),
        title: wTitle,
        notes: text(r['workout notes'], 4000),
        started_at: start.at.toISOString(),
        ended_at: seconds ? new Date(start.at.getTime() + seconds * 1000).toISOString() : null,
        local_date: start.localDate,
        routine_id: null,
        exercises: [],
      };
      workouts.set(wKey, w);
    }
    const exName = title(r['exercise name'], 'Exercise');
    const prev = last.get(wKey);
    let block = prev && prev.name === exName ? prev.block : null;
    if (!block) {
      const occKey = `${wKey}|${exName}`;
      const occ = (occurrences.get(occKey) ?? 0) + 1;
      occurrences.set(occKey, occ);
      block = {
        id: importId('strong', 'exercise', wKey, exName, occ),
        exercise: exercises.byTitle(exName),
        title: exName,
        notes: null,
        superset_group: null,
        sets: [],
      };
      w.exercises.push(block);
      last.set(wKey, { name: exName, block });
    }
    block.notes ??= text(r.notes, 4000);
    const position = block.sets.length;
    block.sets.push({
      id: importId('strong', 'set', block.id, order || position, position),
      type: STRONG_SET_TYPES[order.toLowerCase()] ?? 'normal',
      weight_kg: toKg(r.weight, r['weight unit'] || units.weightUnit),
      reps: int(r.reps, 10_000),
      distance_m: toMeters(r.distance, r['distance unit'] || units.distanceUnit),
      duration_s: qty(r.seconds),
      rpe: rpe(r.rpe),
      rir: null,
      custom_metric: null,
    });
  }
  // Zero-filled columns (Strong writes 0 for "not used") aren't values.
  for (const w of workouts.values()) {
    for (const e of w.exercises) {
      for (const x of e.sets) {
        if (x.weight_kg === 0 && (x.reps ?? 0) === 0) x.weight_kg = null;
        if (x.distance_m === 0) x.distance_m = null;
        if (x.duration_s === 0) x.duration_s = null;
        if (x.reps === 0 && (x.distance_m !== null || x.duration_s !== null)) x.reps = null;
      }
    }
  }
  data.workouts = [...workouts.values()];
  data.exercises = exercises.finish(data.workouts);
  return data;
}
