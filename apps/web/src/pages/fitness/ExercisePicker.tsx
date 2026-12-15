import { EQUIPMENT, MUSCLE_GROUPS } from '@macrotracker/shared/fitness';
import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { api, unwrap } from '../../api/client';
import { SmallOrb } from '../../components/ui';
import { type FitExercise, label, moduleOn, useUnits } from './common';
import { ExerciseThumb } from './ExerciseMedia';

export type ExerciseFilter = {
  q: string;
  muscle: (typeof MUSCLE_GROUPS)[number] | '';
  equipment: (typeof EQUIPMENT)[number] | '';
  custom?: boolean;
  archived?: boolean;
};

/** The library (catalog plus the account's own), searched and filtered on the server. */
export function useExercises(f: ExerciseFilter, limit = 100) {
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
  });
  // The cardio module off hides cardio exercises.
  const exercises = (query.data?.exercises ?? []).filter(
    (e) => moduleOn(units, 'cardio') || (e.type !== 'distance_duration' && e.primary_muscle !== 'cardio'),
  );
  return { ...query, exercises };
}

export function ExerciseFilters({
  filter,
  onChange,
}: {
  filter: ExerciseFilter;
  onChange: (f: ExerciseFilter) => void;
}) {
  return (
    <div className="filters">
      <input
        className="input"
        type="search"
        placeholder="Search exercises"
        aria-label="Search exercises"
        value={filter.q}
        onChange={(e) => onChange({ ...filter, q: e.target.value })}
      />
      <select
        className="input"
        aria-label="Muscle"
        value={filter.muscle}
        onChange={(e) => onChange({ ...filter, muscle: e.target.value as ExerciseFilter['muscle'] })}
      >
        <option value="">All muscles</option>
        {MUSCLE_GROUPS.map((m) => (
          <option key={m} value={m}>
            {label(m)}
          </option>
        ))}
      </select>
      <select
        className="input"
        aria-label="Equipment"
        value={filter.equipment}
        onChange={(e) => onChange({ ...filter, equipment: e.target.value as ExerciseFilter['equipment'] })}
      >
        <option value="">All equipment</option>
        {EQUIPMENT.map((m) => (
          <option key={m} value={m}>
            {label(m)}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Pick one exercise from the library (inside a sheet). */
export function ExercisePicker({ onPick }: { onPick: (e: FitExercise) => void }) {
  const [filter, setFilter] = useState<ExerciseFilter>({ q: '', muscle: '', equipment: '' });
  const list = useExercises(filter, 50);
  return (
    <>
      <ExerciseFilters filter={filter} onChange={setFilter} />
      <div className="card picker-list">
        {list.isPending && (
          <div className="row">
            <SmallOrb label="Searching" />
          </div>
        )}
        {list.exercises.map((e) => (
          <button
            key={e.id}
            type="button"
            className="row"
            data-testid="exercise-option"
            onClick={() => onPick(e)}
          >
            <ExerciseThumb media={e.media} />
            <span className="grow">
              <div className="name">{e.title}</div>
              <div className="secondary small">
                {label(e.primary_muscle)} · {label(e.equipment)}
                {e.is_custom ? ' · custom' : ''}
              </div>
            </span>
          </button>
        ))}
        {list.isSuccess && list.exercises.length === 0 && (
          <div className="row secondary">No exercises found.</div>
        )}
      </div>
    </>
  );
}
