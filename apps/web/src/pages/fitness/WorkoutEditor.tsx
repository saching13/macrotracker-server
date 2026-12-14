import { type ExerciseType, RPE_VALUES, SET_TYPES, type SetType } from '@macrotracker/shared/fitness';
import {
  displayDistanceToMeters,
  displayToKg,
  distanceLabel,
  massLabel,
  metersToDisplayDistance,
} from '@macrotracker/shared/units';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { type FormEvent, useEffect, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { Icon, OrbLoader, Sheet } from '../../components/ui';
import { today } from '../../format';
import {
  type FitExercise,
  type FitSettings,
  fmtClock,
  SET_TYPE_LABELS,
  setFields,
  useExerciseMap,
  useInvalidateFitness,
  useUnits,
  weightInput,
} from './common';
import { ExercisePicker } from './ExercisePicker';

/*
 * Add a past workout, or edit one: a set grid per exercise. Live sessions
 * (rest timers, wake lock, starting from a routine) belong to the phone app;
 * a routine can only prefill the grid here. Values are typed in the user's
 * units and saved in metric.
 */

interface DraftSet {
  key: string;
  id?: string;
  type: SetType;
  weight: string;
  reps: string;
  duration: string;
  distance: string;
  /** The stored distance, shown once the exercise's type (meters, or km/mi) is known. */
  distance_m?: number | null;
  rpe: string;
}
interface DraftExercise {
  key: string;
  id?: string;
  exercise_id: string;
  title: string;
  type: ExerciseType | null;
  superset_group: number | null;
  substituted_for: string | null;
  notes: string;
  sets: DraftSet[];
}
interface Draft {
  title: string;
  date: string;
  start: string;
  minutes: string;
  notes: string;
  routine_id: string | null;
  exercises: DraftExercise[];
}

const emptySet = (type: SetType = 'normal'): DraftSet => ({
  key: newId(),
  type,
  weight: '',
  reps: '',
  duration: '',
  distance: '',
  rpe: '',
});

const num = (s: string) => {
  const n = Number(s.trim().replace(',', '.'));
  return s.trim() === '' || !Number.isFinite(n) ? null : n;
};

/** "90", "1:30" or "1:02:03" → seconds. */
export function parseClock(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  if (!/^\d+(:\d{1,2}){0,2}$/.test(t)) return num(t);
  return t.split(':').reduce((a, p) => a * 60 + Number(p), 0);
}

const pad = (n: number) => String(n).padStart(2, '0');
const localTime = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** A short distance (`short_distance_weight`) is in meters; others in the user's km or mi. */
const isShort = (t: ExerciseType | null) => t === 'short_distance_weight';

function draftFromWorkout(w: Schemas['FitWorkout'], units: FitSettings): Draft {
  return {
    title: w.title,
    date: w.local_date,
    start: localTime(w.started_at),
    minutes: w.duration_s != null ? String(Math.round(w.duration_s / 60)) : '',
    notes: w.notes ?? '',
    routine_id: w.routine_id,
    exercises: w.exercises.map((e) => ({
      key: e.id,
      id: e.id,
      exercise_id: e.exercise_id,
      title: e.exercise_title,
      type: null,
      superset_group: e.superset_group,
      substituted_for: e.substituted_for,
      notes: e.notes ?? '',
      sets: e.sets.map((s) => ({
        key: s.id,
        id: s.id,
        type: s.type,
        weight: weightInput(s.weight_kg, units.unit_weight),
        reps: s.reps == null ? '' : String(s.reps),
        duration: s.duration_s == null ? '' : fmtClock(s.duration_s),
        distance: '',
        distance_m: s.distance_m,
        rpe: s.rpe == null ? '' : String(s.rpe),
      })),
    })),
  };
}

function draftFromRoutine(
  r: Schemas['FitRoutine'],
  titles: Map<string, FitExercise>,
  date: string,
  units: FitSettings,
): Draft {
  return {
    title: r.title,
    date,
    start: '18:00',
    minutes: '60',
    notes: '',
    routine_id: r.id,
    exercises: r.exercises.map((e) => ({
      key: newId(),
      exercise_id: e.exercise_id,
      title: titles.get(e.exercise_id)?.title ?? e.exercise_id,
      type: titles.get(e.exercise_id)?.type ?? null,
      superset_group: e.superset_group,
      substituted_for: null,
      notes: '',
      sets: e.sets.map((s) => ({
        ...emptySet(s.type),
        weight: weightInput(s.weight_kg, units.unit_weight),
        reps: s.reps_max != null ? String(s.reps_max) : s.reps_min != null ? String(s.reps_min) : '',
        duration: s.duration_s == null ? '' : fmtClock(s.duration_s),
        distance_m: s.distance_m,
      })),
    })),
  };
}

/** Once the type is known: the stored distance in the unit its input takes. */
function withType(e: DraftExercise, type: ExerciseType | null, units: FitSettings): DraftExercise {
  return {
    ...e,
    type,
    sets: e.sets.map((s) =>
      s.distance_m == null || s.distance !== ''
        ? s
        : {
            ...s,
            distance: String(
              Math.round(
                (isShort(type) ? s.distance_m : metersToDisplayDistance(s.distance_m, units.unit_distance)) *
                  1000,
              ) / 1000,
            ),
            distance_m: null,
          },
    ),
  };
}

export function NewWorkoutPage() {
  const search = useSearch({ from: '/fitness/workouts/new' });
  const units = useUnits();
  const date = search.date ?? today();
  const routine = useQuery({
    queryKey: ['fitness', 'routine', search.routine],
    queryFn: () =>
      unwrap(api.GET('/fitness/v1/routines/{id}', { params: { path: { id: search.routine! } } })),
    enabled: !!search.routine,
  });
  const exercises = useExerciseMap(routine.data?.exercises.map((e) => e.exercise_id) ?? []);
  if (search.routine && routine.isPending) return <OrbLoader message="Loading the routine…" />;
  const ready = !routine.data || routine.data.exercises.every((e) => exercises.has(e.exercise_id));
  if (!ready) return <OrbLoader message="Loading the routine…" />;
  const initial: Draft = routine.data
    ? draftFromRoutine(routine.data, exercises, date, units)
    : { title: 'Workout', date, start: '18:00', minutes: '60', notes: '', routine_id: null, exercises: [] };
  return <WorkoutEditor heading="Add past workout" initial={initial} />;
}

export function EditWorkoutPage() {
  const { id } = useParams({ from: '/fitness/workouts/$id/edit' });
  const units = useUnits();
  const workout = useQuery({
    queryKey: ['fitness', 'workout', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/workouts/{id}', { params: { path: { id } } })),
  });
  if (workout.isPending) return <OrbLoader message="Loading the workout…" />;
  if (workout.isError) return <p className="error">{workout.error.message}</p>;
  return (
    <WorkoutEditor
      heading="Edit workout"
      id={id}
      initial={draftFromWorkout(workout.data, units)}
      scheduleSlot={workout.data.schedule_slot}
    />
  );
}

function WorkoutEditor({
  heading,
  id,
  initial,
  scheduleSlot,
}: {
  heading: string;
  id?: string;
  initial: Draft;
  scheduleSlot?: string | null;
}) {
  const units = useUnits();
  const navigate = useNavigate();
  const invalidate = useInvalidateFitness();
  const [draft, setDraft] = useState<Draft>(initial);
  const [picking, setPicking] = useState<{ swap?: string } | null>(null);
  const [removed, setRemoved] = useState<{ exercise: DraftExercise; index: number } | null>(null);
  const [workoutId] = useState(() => id ?? newId());
  const types = useExerciseMap(draft.exercises.map((e) => e.exercise_id));

  // Fill in exercise types once the library answers.
  useEffect(() => {
    if (draft.exercises.some((e) => e.type === null && types.has(e.exercise_id))) {
      setDraft((d) => ({
        ...d,
        exercises: d.exercises.map((e) =>
          e.type === null && types.has(e.exercise_id)
            ? withType(e, types.get(e.exercise_id)!.type, units)
            : e,
        ),
      }));
    }
  }, [types, draft.exercises, units]);

  const setExercise = (key: string, f: (e: DraftExercise) => DraftExercise) =>
    setDraft((d) => ({ ...d, exercises: d.exercises.map((e) => (e.key === key ? f(e) : e)) }));
  const setSet = (ex: string, key: string, patch: Partial<DraftSet>) =>
    setExercise(ex, (e) => ({ ...e, sets: e.sets.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));

  const save = useMutation({
    mutationFn: () => {
      const started = new Date(`${draft.date}T${draft.start || '12:00'}`);
      const minutes = num(draft.minutes);
      const body: Schemas['CreateFitWorkout'] = {
        id: workoutId,
        title: draft.title.trim() || 'Workout',
        notes: draft.notes.trim() || null,
        local_date: draft.date,
        started_at: started.toISOString(),
        ended_at: minutes != null ? new Date(started.getTime() + minutes * 60_000).toISOString() : null,
        routine_id: draft.routine_id,
        ...(scheduleSlot !== undefined ? { schedule_slot: scheduleSlot } : {}),
        exercises: draft.exercises.map((e) => {
          const f = setFields(e.type ?? 'weight_reps');
          return {
            ...(e.id ? { id: e.id } : {}),
            exercise_id: e.exercise_id,
            exercise_title: e.title,
            superset_group: e.superset_group,
            substituted_for: e.substituted_for,
            notes: e.notes.trim() || null,
            sets: e.sets.map((s) => {
              const w = num(s.weight);
              const d = num(s.distance);
              return {
                ...(s.id ? { id: s.id } : {}),
                type: s.type,
                weight_kg: f.weight && w != null ? displayToKg(w, units.unit_weight) : null,
                reps: f.reps ? num(s.reps) : null,
                duration_s: f.duration ? parseClock(s.duration) : null,
                distance_m: !f.distance
                  ? null
                  : d == null
                    ? (s.distance_m ?? null)
                    : isShort(e.type)
                      ? d
                      : displayDistanceToMeters(d, units.unit_distance),
                rpe: num(s.rpe),
              };
            }),
          };
        }),
      };
      return unwrap(api.POST('/fitness/v1/workouts', { body }));
    },
    onSuccess: async (w) => {
      await invalidate();
      await navigate({ to: '/fitness/workouts/$id', params: { id: w.id } });
    },
  });

  const pick = (x: FitExercise) => {
    if (picking?.swap) {
      setExercise(picking.swap, (e) => ({
        ...e,
        exercise_id: x.id,
        title: x.title,
        type: x.type,
        substituted_for: e.substituted_for ?? (e.exercise_id === x.id ? null : e.exercise_id),
      }));
    } else {
      setDraft((d) => ({
        ...d,
        exercises: [
          ...d.exercises,
          {
            key: newId(),
            exercise_id: x.id,
            title: x.title,
            type: x.type,
            superset_group: null,
            substituted_for: null,
            notes: '',
            sets: [emptySet()],
          },
        ],
      }));
    }
    setPicking(null);
  };

  const toggleSuperset = (index: number) =>
    setDraft((d) => {
      const xs = [...d.exercises];
      const cur = xs[index]!;
      const prev = xs[index - 1];
      if (!prev) return d;
      if (cur.superset_group != null && cur.superset_group === prev.superset_group) {
        xs[index] = { ...cur, superset_group: null };
      } else {
        const group = prev.superset_group ?? Math.max(-1, ...xs.map((e) => e.superset_group ?? -1)) + 1;
        xs[index - 1] = { ...prev, superset_group: group };
        xs[index] = { ...cur, superset_group: group };
      }
      return { ...d, exercises: xs };
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <>
      <form onSubmit={submit}>
        <p>
          <Link
            className="button plain"
            to={id ? '/fitness/workouts/$id' : '/fitness/workouts'}
            params={{ id: id ?? '' }}
          >
            ‹ Cancel
          </Link>
        </p>
        <h1>{heading}</h1>
        <div className="card form-card">
          <label className="field">
            <span>Title</span>
            <input
              className="input"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <div className="field-row">
            <label className="field">
              <span>Date</span>
              <input
                className="input"
                type="date"
                required
                value={draft.date}
                max={today()}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Start</span>
              <input
                className="input"
                type="time"
                value={draft.start}
                onChange={(e) => setDraft({ ...draft, start: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Minutes</span>
              <input
                className="input"
                inputMode="numeric"
                value={draft.minutes}
                onChange={(e) => setDraft({ ...draft, minutes: e.target.value })}
              />
            </label>
          </div>
          <label className="field">
            <span>Notes</span>
            <textarea
              className="input"
              rows={2}
              value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
            />
          </label>
        </div>

        {draft.exercises.map((e, i) => {
          const f = setFields(e.type ?? 'weight_reps');
          const linked =
            i > 0 && e.superset_group != null && e.superset_group === draft.exercises[i - 1]!.superset_group;
          return (
            <section key={e.key} data-testid="editor-exercise">
              <div className="exercise-head">
                <h2 className="section-header grow">
                  {e.superset_group != null && <span className="badge">Superset {e.superset_group + 1}</span>}{' '}
                  {e.title}
                </h2>
                <button
                  className="button plain small-button"
                  type="button"
                  onClick={() => setPicking({ swap: e.key })}
                >
                  Swap
                </button>
                {i > 0 && (
                  <button
                    className="button plain small-button"
                    type="button"
                    aria-pressed={linked}
                    onClick={() => toggleSuperset(i)}
                  >
                    {linked ? 'Unlink' : 'Superset'}
                  </button>
                )}
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`Remove ${e.title}`}
                  onClick={() => {
                    setRemoved({ exercise: e, index: i });
                    setDraft((d) => ({ ...d, exercises: d.exercises.filter((x) => x.key !== e.key) }));
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
              <div className="card">
                <div className="set-grid" role="table" aria-label={`${e.title} sets`}>
                  <div className="set-grid-row head secondary small" role="row">
                    <span role="columnheader">Set</span>
                    {f.weight && <span role="columnheader">{massLabel(units.unit_weight)}</span>}
                    {f.reps && <span role="columnheader">Reps</span>}
                    {f.distance && (
                      <span role="columnheader">
                        {isShort(e.type) ? 'm' : distanceLabel(units.unit_distance)}
                      </span>
                    )}
                    {f.duration && <span role="columnheader">Time</span>}
                    <span role="columnheader">RPE</span>
                    <span role="columnheader" />
                  </div>
                  {e.sets.map((s, n) => (
                    <div className="set-grid-row" role="row" key={s.key}>
                      <select
                        className="input compact"
                        aria-label={`Set ${n + 1} type`}
                        value={s.type}
                        onChange={(x) => setSet(e.key, s.key, { type: x.target.value as SetType })}
                      >
                        {SET_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t === 'normal' ? String(n + 1) : SET_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                      {f.weight && (
                        <input
                          className="input compact"
                          inputMode="decimal"
                          aria-label={`Set ${n + 1} weight (${massLabel(units.unit_weight)})`}
                          value={s.weight}
                          onChange={(x) => setSet(e.key, s.key, { weight: x.target.value })}
                        />
                      )}
                      {f.reps && (
                        <input
                          className="input compact"
                          inputMode="numeric"
                          aria-label={`Set ${n + 1} reps`}
                          value={s.reps}
                          onChange={(x) => setSet(e.key, s.key, { reps: x.target.value })}
                        />
                      )}
                      {f.distance && (
                        <input
                          className="input compact"
                          inputMode="decimal"
                          aria-label={`Set ${n + 1} distance`}
                          value={s.distance}
                          onChange={(x) => setSet(e.key, s.key, { distance: x.target.value })}
                        />
                      )}
                      {f.duration && (
                        <input
                          className="input compact"
                          placeholder="m:ss"
                          aria-label={`Set ${n + 1} time`}
                          value={s.duration}
                          onChange={(x) => setSet(e.key, s.key, { duration: x.target.value })}
                        />
                      )}
                      <select
                        className="input compact"
                        aria-label={`Set ${n + 1} RPE`}
                        value={s.rpe}
                        onChange={(x) => setSet(e.key, s.key, { rpe: x.target.value })}
                      >
                        <option value="">–</option>
                        {RPE_VALUES.map((r) => (
                          <option key={r} value={String(r)}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <button
                        className="icon-button"
                        type="button"
                        aria-label={`Delete set ${n + 1}`}
                        onClick={() =>
                          setExercise(e.key, (x) => ({ ...x, sets: x.sets.filter((y) => y.key !== s.key) }))
                        }
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  className="row"
                  type="button"
                  onClick={() =>
                    setExercise(e.key, (x) => {
                      const last = x.sets.at(-1);
                      return {
                        ...x,
                        sets: [...x.sets, last ? { ...last, key: newId(), id: undefined } : emptySet()],
                      };
                    })
                  }
                >
                  <span className="grow">+ Add set</span>
                </button>
              </div>
            </section>
          );
        })}

        {removed && (
          <div className="card toast" role="status">
            <div className="row">
              <span className="grow">Removed {removed.exercise.title}</span>
              <button
                className="button plain"
                type="button"
                onClick={() => {
                  setDraft((d) => {
                    const xs = [...d.exercises];
                    xs.splice(Math.min(removed.index, xs.length), 0, removed.exercise);
                    return { ...d, exercises: xs };
                  });
                  setRemoved(null);
                }}
              >
                Undo
              </button>
            </div>
          </div>
        )}

        <p>
          <button className="button tonal wide" type="button" onClick={() => setPicking({})}>
            <Icon name="add" /> Add exercise
          </button>
        </p>
        {save.isError && <p className="error">{save.error.message}</p>}
        <p>
          <button className="button wide" type="submit" disabled={save.isPending || !draft.date}>
            {save.isPending ? 'Saving…' : 'Save workout'}
          </button>
        </p>
      </form>
      {picking && (
        <Sheet title={picking.swap ? 'Swap exercise' : 'Add exercise'} onClose={() => setPicking(null)}>
          <ExercisePicker onPick={pick} />
        </Sheet>
      )}
    </>
  );
}
