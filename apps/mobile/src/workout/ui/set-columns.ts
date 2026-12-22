import type { DistanceUnit, ExerciseType, WeightUnit } from '@macrotracker/shared';
import { units } from '@macrotracker/shared';
import { useWindowDimensions } from 'react-native';
import { FIELDS, distanceUnit } from '../fields';

/** Text in the set table stops growing at the largest standard size, so its columns still fit. */
export const MAX_TEXT_SCALE = 1.35;
/** Above this, Previous goes under the values even where it would fit beside them. */
const PREVIOUS_BESIDE_UNTIL = 1.15;
/** The least room for Previous beside the values. */
const PREVIOUS_WIDTH = 52;
/** The page's margins, the rows' own padding, and the gap between columns (set-row.tsx). */
const MARGINS = 32;
const START_PADDING = 10;
/** The check's own touch area reaches the edge; without it the last field keeps the card's margin. */
const END_PADDING = { check: 6, plain: 16 };
const GAP = 6;
/** The stopwatch button beside the time, with its gap. */
export const STOPWATCH_WIDTH = 28;
/** Between a rep range's two fields. */
export const DASH_WIDTH = 12;

const WIDTH = { set: 32, weight: 60, reps: 46, distance: 60, duration: 58, effort: 46, check: 44 } as const;
export type SetColumn = keyof typeof WIDTH;

export interface SetTable {
  type: ExerciseType;
  check: boolean;
  stopwatch: boolean;
  /** A routine's plan: two rep fields, and no Previous or effort. */
  repRange?: boolean;
}

export interface SetColumns {
  width: (c: SetColumn) => number;
  /** The most the table's text may grow. */
  textScale: number;
  previousBeside: boolean;
  /** After the last column. */
  endPadding: number;
}

/** Column widths that follow the text size as far as the screen has room, so nothing is cut off. */
export function fitColumns(window: { width: number; fontScale: number }, table: SetTable): SetColumns {
  const values = (['weight', 'reps', 'distance', 'duration'] as const).filter((f) =>
    FIELDS[table.type].includes(f),
  );
  const range = !!table.repRange && values.includes('reps');
  const growing =
    WIDTH.set +
    values.reduce((n, c) => n + WIDTH[c], 0) +
    (range ? WIDTH.reps : 0) +
    (table.repRange ? 0 : WIDTH.effort);
  const gaps = values.length + (table.repRange ? 1 : 2) + (table.check ? 1 : 0);
  const endPadding = table.check ? END_PADDING.check : END_PADDING.plain;
  const fixed =
    START_PADDING +
    endPadding +
    GAP * gaps +
    (range ? DASH_WIDTH : 0) +
    (table.check ? WIDTH.check : 0) +
    (table.stopwatch && values.includes('duration') ? STOPWATCH_WIDTH : 0);
  const room = window.width - MARGINS - fixed;
  const scale = Math.min(Math.max(1, window.fontScale), MAX_TEXT_SCALE, room / growing);
  return {
    width: (c) => (c === 'check' ? WIDTH.check : Math.floor(WIDTH[c] * scale)),
    textScale: Math.max(1, scale),
    endPadding,
    previousBeside: window.fontScale <= PREVIOUS_BESIDE_UNTIL && room - growing * scale >= PREVIOUS_WIDTH,
  };
}

/** The set table's columns, for its headings and rows alike. */
export function useSetColumns(table: SetTable): SetColumns {
  const { width, fontScale } = useWindowDimensions();
  return fitColumns({ width, fontScale }, table);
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
