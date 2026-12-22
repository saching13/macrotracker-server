import { EQUIPMENT, MUSCLE_GROUPS } from '@macrotracker/shared/fitness';
import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { api, unwrap } from '../../api/client';
import { ErrorText, ListRow, Loading, SearchField, Section } from '../../ui';
import { type FitExercise, label, moduleOn, useUnits } from './common';
import { ExerciseThumb } from './ExerciseMedia';
import './editors.css';

export type ExerciseFilter = {
  q: string;
  muscle: (typeof MUSCLE_GROUPS)[number] | '';
  equipment: (typeof EQUIPMENT)[number] | '';
  custom?: boolean;
  archived?: boolean;
};

export const NO_FILTER: ExerciseFilter = { q: '', muscle: '', equipment: '' };

/** "None" would read as nothing chosen. */
export const equipmentName = (e: FitExercise['equipment']) => (e === 'none' ? 'No equipment' : label(e));

/** The library (catalog plus the account's own), searched and filtered on the server. */
export function useExercises(f: ExerciseFilter, limit = 100, enabled = true) {
  const units = useUnits();
  const q = useDeferredValue(f.q.trim());
  const query = useQuery({
    queryKey: ['fitness', 'exercises', q, f.muscle, f.equipment, f.custom, f.archived, limit],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/exercises', {
          params: {
            query: {
              limit,
              ...(q ? { q } : {}),
              ...(f.muscle ? { muscle: f.muscle } : {}),
              ...(f.equipment ? { equipment: f.equipment } : {}),
              ...(f.custom !== undefined ? { custom: f.custom ? 'true' : 'false' } : {}),
              ...(f.archived ? { archived: 'true' } : {}),
            },
          },
        }),
      ),
    placeholderData: (prev) => prev,
    enabled,
  });
  // A failed search leaves the list that was there.
  const [last, setLast] = useState(query.data);
  if (query.data && query.data !== last) setLast(query.data);
  const found = (query.data ?? last)?.exercises ?? [];
  // The cardio module off hides cardio exercises.
  const exercises = found.filter(
    (e) => moduleOn(units, 'cardio') || (e.type !== 'distance_duration' && e.primary_muscle !== 'cardio'),
  );
  return { ...query, exercises, found: found.length };
}

/** The search field and the muscle and equipment menus. */
export function ExerciseFilterFields({
  filter,
  onChange,
  autoFocus,
}: {
  filter: ExerciseFilter;
  onChange: (change: Partial<ExerciseFilter>) => void;
  autoFocus?: boolean;
}) {
  return (
    <>
      <SearchField
        label="Search exercises"
        placeholder="Search exercises"
        value={filter.q}
        onChange={(q) => onChange({ q })}
        autoFocus={autoFocus}
      />
      <div className="filter-row">
        <select
          className="filter"
          aria-label="Muscle"
          value={filter.muscle}
          onChange={(e) => onChange({ muscle: e.target.value as ExerciseFilter['muscle'] })}
        >
          <option value="">All Muscles</option>
          {MUSCLE_GROUPS.map((m) => (
            <option key={m} value={m}>
              {label(m)}
            </option>
          ))}
        </select>
        <select
          className="filter"
          aria-label="Equipment"
          value={filter.equipment}
          onChange={(e) => onChange({ equipment: e.target.value as ExerciseFilter['equipment'] })}
        >
          <option value="">All Equipment</option>
          {EQUIPMENT.map((m) => (
            <option key={m} value={m}>
              {equipmentName(m)}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}

/** Picks one exercise from the library, in a sheet that stays the same height while the list changes. */
export function ExercisePicker({ onPick }: { onPick: (e: FitExercise) => void }) {
  const [filter, setFilter] = useState(NO_FILTER);
  const list = useExercises(filter, 50);
  return (
    <div className="exercise-picker">
      <ExerciseFilterFields filter={filter} onChange={(f) => setFilter({ ...filter, ...f })} autoFocus />
      <ErrorText error={list.error} />
      {list.isPending ? (
        <Loading label="Searching" />
      ) : (
        <Section>
          {list.exercises.map((e) => (
            <button
              key={e.id}
              type="button"
              className="list-row"
              data-testid="exercise-option"
              onClick={() => onPick(e)}
            >
              <ExerciseThumb media={e.media} />
              <span className="row-text">
                <span>{e.title}</span>
                <span className="row-detail">
                  {label(e.primary_muscle)} · {equipmentName(e.equipment)}
                  {e.is_custom ? ' · Custom' : ''}
                </span>
              </span>
            </button>
          ))}
          {list.isSuccess && list.exercises.length === 0 && <ListRow title="No exercises found." />}
        </Section>
      )}
    </div>
  );
}
