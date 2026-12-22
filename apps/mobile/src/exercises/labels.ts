import type { Equipment, ExerciseType, MuscleGroup } from '@macrotracker/shared';
import type { LibraryExercise } from '../workout/types';

/* What the exercise lists, menus and forms call a muscle, a piece of equipment and a way to log. */

const title = (v: string) =>
  v
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

export const muscleName = (m: MuscleGroup): string => title(m);
export const equipmentName = (e: Equipment): string => (e === 'none' ? 'No Equipment' : title(e));

export const TYPE_NAME: Record<ExerciseType, string> = {
  weight_reps: 'Weight and Reps',
  reps_only: 'Reps Only',
  bodyweight_reps: 'Bodyweight Reps',
  bodyweight_assisted_reps: 'Assisted Bodyweight Reps',
  duration: 'Time',
  weight_duration: 'Weight and Time',
  distance_duration: 'Distance and Time',
  short_distance_weight: 'Weight and Distance',
};

export const sessionsText = (n: number): string => (n === 1 ? '1 session' : `${n} sessions`);

/** "Chest · Barbell". */
export const exerciseDetail = (e: LibraryExercise): string =>
  `${muscleName(e.primary_muscle)} · ${equipmentName(e.equipment)}`;
