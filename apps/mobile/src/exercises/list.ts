import type { GroupedSection, MenuItem } from '@macrotracker/native-ui';
import { EQUIPMENT, EXERCISE_TYPES, type LoggedWorkout, MUSCLE_GROUPS } from '@macrotracker/shared';
import { type LibraryFilter, NO_FILTER, filterLibrary } from '../stats/view';
import { isCustom } from '../workout/library';
import type { LibraryExercise } from '../workout/types';
import { TYPE_NAME, equipmentName, muscleName } from './labels';

/* The exercise lists (the library and the picker): their sections and their Filter menu. */

const NONE: ReadonlySet<string> = new Set();

/** The exercises that match, suggested ones first, then the account's own, then the rest. */
export function exerciseSections(
  library: ReadonlyMap<string, LibraryExercise>,
  filter: LibraryFilter,
  {
    suggestions = [],
    exclude = NONE,
  }: { suggestions?: readonly string[]; exclude?: ReadonlySet<string> } = {},
): GroupedSection<LibraryExercise>[] {
  const matches = filterLibrary(library, filter).filter((e) => !exclude.has(e.id));
  // In the order they were suggested: the planned exercise, then its backups.
  const suggested = [...new Set(suggestions)].flatMap((id) => matches.find((e) => e.id === id) ?? []);
  const rest = matches.filter((e) => !suggested.includes(e));
  return [
    { key: 'suggested', title: 'Suggested', data: suggested },
    { key: 'mine', title: 'My Exercises', data: rest.filter(isCustom) },
    { key: 'all', title: 'All Exercises', data: rest.filter((e) => !isCustom(e)) },
  ].filter((s) => s.data.length > 0);
}

/** The archived exercises that match, the account's own and catalog ones alike. */
export function archivedSections(
  exercises: ReadonlyMap<string, LibraryExercise>,
  filter: LibraryFilter,
): GroupedSection<LibraryExercise>[] {
  const data = filterLibrary(exercises, filter).filter((e) => e.own?.archived);
  return data.length ? [{ key: 'archived', title: 'Archived', data }] : [];
}

/** In how many finished workouts each exercise was. */
export function sessionCounts(history: readonly LoggedWorkout[]): ReadonlyMap<string, number> {
  const n = new Map<string, number>();
  for (const w of history) {
    for (const id of new Set(w.exercises.map((e) => e.exercise_id))) n.set(id, (n.get(id) ?? 0) + 1);
  }
  return n;
}

export interface ExerciseFilter extends LibraryFilter {
  /** Only archived exercises, which are in no other list. */
  archived: boolean;
}

export const NO_EXERCISE_FILTER: ExerciseFilter = { ...NO_FILTER, archived: false };

/** What the menu's filters are set to, in words; empty when none is on. */
export const filterNames = (f: ExerciseFilter): string[] =>
  [
    f.muscle && muscleName(f.muscle),
    f.equipment && equipmentName(f.equipment),
    f.type && TYPE_NAME[f.type],
    f.archived && 'Archived',
  ].filter((x) => typeof x === 'string');

/** The Filter menu; it offers Archived only where archived exercises can be listed. */
export function filterMenu(
  f: ExerciseFilter,
  set: (patch: Partial<ExerciseFilter>) => void,
  { archived }: { archived: boolean },
): MenuItem[] {
  const by = <K extends 'muscle' | 'equipment' | 'type'>(
    key: K,
    title: string,
    all: string,
    values: readonly NonNullable<ExerciseFilter[K]>[],
    name: (v: NonNullable<ExerciseFilter[K]>) => string,
  ): MenuItem => {
    const value = f[key] as NonNullable<ExerciseFilter[K]> | null;
    const choose = (v: ExerciseFilter[K]) => set({ [key]: v } as Partial<ExerciseFilter>);
    return {
      key,
      title: value === null ? title : `${title}: ${name(value)}`,
      submenu: [
        {
          key: `${key}-all`,
          title: all,
          checked: value === null,
          onPress: () => choose(null as ExerciseFilter[K]),
        },
        ...values.map((v) => ({
          key: `${key}-${v}`,
          title: name(v),
          checked: v === value,
          onPress: () => choose(v),
        })),
      ],
    };
  };
  return [
    by('muscle', 'Muscle', 'All Muscles', MUSCLE_GROUPS, muscleName),
    by('equipment', 'Equipment', 'All Equipment', EQUIPMENT, equipmentName),
    by('type', 'Type', 'All Types', EXERCISE_TYPES, (t) => TYPE_NAME[t]),
    ...(archived
      ? [
          {
            key: 'archived',
            title: 'Archived',
            checked: f.archived,
            onPress: () => set({ archived: !f.archived }),
          },
        ]
      : []),
    ...(filterNames(f).length
      ? [
          {
            key: 'clear',
            title: 'Clear Filters',
            icon: 'close' as const,
            onPress: () => set({ ...NO_EXERCISE_FILTER, query: f.query }),
          },
        ]
      : []),
  ];
}
