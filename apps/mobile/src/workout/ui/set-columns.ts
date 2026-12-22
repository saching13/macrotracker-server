import type { DistanceUnit, ExerciseType, WeightUnit } from '@macrotracker/shared';
import { units } from '@macrotracker/shared';
import { useWindowDimensions } from 'react-native';
import { FIELDS, distanceUnit } from '../fields';

/** Text in the set table stops growing at the largest standard size, so its columns still fit. */
export const MAX_TEXT_SCALE = 1.35;
/** Above this there's no room beside the values: Previous goes under them. */
const PREVIOUS_BESIDE_UNTIL = 1.15;

const WIDTH = { set: 32, weight: 60, reps: 46, distance: 60, duration: 58, effort: 46, check: 44 } as const;
export type SetColumn = keyof typeof WIDTH;

/** The set table's columns, for its headings and rows alike. */
export function useSetColumns(): { width: (c: SetColumn) => number; previousBeside: boolean } {
  const scale = Math.min(useWindowDimensions().fontScale, MAX_TEXT_SCALE);
  return {
    width: (c) => (c === 'check' ? WIDTH.check : Math.round(WIDTH[c] * Math.max(1, scale))),
    previousBeside: scale <= PREVIOUS_BESIDE_UNTIL,
  };
}

/** An exercise's value columns with their headings, in the order they're filled in. */
export function valueColumns(
  type: ExerciseType,
  unit: WeightUnit,
  distance: DistanceUnit,
): { key: 'weight' | 'reps' | 'distance' | 'duration'; heading: string }[] {
  const fields = FIELDS[type];
  return [
    { key: 'weight' as const, heading: units.massLabel(unit) },
    { key: 'reps' as const, heading: 'Reps' },
    { key: 'distance' as const, heading: distanceUnit(type, distance) },
    { key: 'duration' as const, heading: 'Time' },
  ].filter((c) => fields.includes(c.key));
}
