import {
  type ExerciseType,
  RIR_MAX,
  RPE_VALUES,
  scheduleSlotText,
  SET_TYPES,
  type SetType,
} from '@macrotracker/shared/fitness';
import {
  displayDistanceToMeters,
  displayToKg,
  distanceLabel,
  massLabel,
  metersToDisplayDistance,
} from '@macrotracker/shared/units';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { type FormEvent, Fragment, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { Icon, OrbLoader, Sheet } from '../../components/ui';
import { today } from '../../format';
import {
  dropLoneSupersets,
  type FitExercise,
  fmtClock,
  inputText,
  inputValue,
  parseDecimal,
  SET_TYPE_LABELS,
  setFields,
  type StoredInput,
  storedInput,
  toggleSupersetAt,
  useExerciseLookup,
  useInvalidateFitness,
  useUnits,
  weightInput,
} from './common';
import { ExercisePicker } from './ExercisePicker';
import { setPlates, useGymFor } from './Gyms';

/*
 * Add a past workout, or edit one: a set grid per exercise. Live sessions
 * (rest timers, wake lock, starting from a routine) belong to the phone app;
 * a routine can only prefill the grid here. Values are typed in the user's
 * units and saved in metric; values the user didn't touch go back exactly as
 * stored (see StoredInput), and the columns this page doesn't edit (targets,
 * completion times, custom metrics) are carried through, since saving
 * replaces the whole workout.
 */

/** Set columns the grid doesn't show: sent back as they were. */
type KeptSetFields = Pick<
  Schemas['FitWorkoutSet'],
  'custom_metric' | 'completed_at' | 'target_weight_kg' | 'target_reps' | 'target_reason'
>;
const NOTHING_KEPT: KeptSetFields = {
  custom_metric: null,
  completed_at: null,
  target_weight_kg: null,
  target_reps: null,
  target_reason: null,
};

interface DraftSet {
  key: string;
  id?: string;
  type: SetType;
  /** kg */
  weight: StoredInput;
  reps: string;
  /** seconds */
  duration: StoredInput;
  /** meters */
  distance: StoredInput;
  rpe: string;
  rir: string;
  kept: KeptSetFields;
}
interface DraftExercise {
  key: string;
  id?: string;
  exercise_id: string;
  /** The title snapshot; null when the exercise couldn't be looked up (shown by id, snapshotted by the server). */
  title: string | null;
  /** Known when picked here; otherwise from the library lookup. */
  type: ExerciseType | null;
  superset_group: number | null;
  substituted_for: string | null;
  notes: string;
  sets: DraftSet[];
}
/** An existing workout's timing, kept unless the user changes it. */
interface Origin {
  date: string;
  start: string;
  minutes: string;
  started_at: string;
  ended_at: string | null;
}
interface Draft {
  title: string;
  date: string;
  start: string;
  minutes: string;
  notes: string;
  routine_id: string | null;
  exercises: DraftExercise[];
  origin?: Origin;
}

const emptySet = (type: SetType = 'normal'): DraftSet => ({
  key: newId(),
  type,
  weight: storedInput(null),
  reps: '',
  duration: storedInput(null),
  distance: storedInput(null),
  rpe: '',
  rir: '',
  kept: NOTHING_KEPT,
});

const num = parseDecimal;
const int = (s: string) => {
  const n = parseDecimal(s);
  return n != null && Number.isInteger(n) ? n : null;
};

/** "90", "1:30" or "1:02:03" → seconds. */
export function parseClock(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  if (!/^\d+(:\d{1,2}){0,2}$/.test(t)) return num(t);
  return t.split(':').reduce((a, p) => a * 60 + Number(p), 0);
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "18:05" in the browser's time zone. */
const localTime = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * A date and "HH:MM" as an instant, read in the browser's time zone: the
 * zone the start field shows an existing start in (`localTime`), so an
 * unchanged field maps back to the same minute.
 */
export function localInstant(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = (time || '12:00').split(':').map(Number);
  return new Date(y!, m! - 1, d!, h ?? 12, min ?? 0);
}

/** A short distance (`short_distance_weight`) is in meters; others in the user's km or mi. */
const isShort = (t: ExerciseType | null) => t === 'short_distance_weight';

const RIR_VALUES = Array.from({ length: RIR_MAX + 1 }, (_, i) => i);

const round3 = (x: number) => String(Math.round(x * 1000) / 1000);

function draftFromWorkout(w: Schemas['FitWorkout']): Draft {
  const start = localTime(w.started_at);
  const minutes = w.duration_s != null ? String(Math.round(w.duration_s / 60)) : '';
  return {
    title: w.title,
    date: w.local_date,
    start,
    minutes,
    notes: w.notes ?? '',
    routine_id: w.routine_id,
    origin: { date: w.local_date, start, minutes, started_at: w.started_at, ended_at: w.ended_at },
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
        weight: storedInput(s.weight_kg),
        reps: s.reps == null ? '' : String(s.reps),
        duration: storedInput(s.duration_s),
        distance: storedInput(s.distance_m),
        rpe: s.rpe == null ? '' : String(s.rpe),
        rir: s.rir == null ? '' : String(s.rir),
        kept: {
          custom_metric: s.custom_metric,
          completed_at: s.completed_at,
          target_weight_kg: s.target_weight_kg,
          target_reps: s.target_reps,
          target_reason: s.target_reason,
        },
      })),
    })),
  };
}

function draftFromRoutine(r: Schemas['FitRoutine'], library: Map<string, FitExercise>, date: string): Draft {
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
      title: library.get(e.exercise_id)?.title ?? null,
      type: library.get(e.exercise_id)?.type ?? null,
      superset_group: e.superset_group,
      substituted_for: null,
      notes: '',
      sets: e.sets.map((s) => ({
        ...emptySet(s.type),
        weight: storedInput(s.weight_kg),
        reps: s.reps_max != null ? String(s.reps_max) : s.reps_min != null ? String(s.reps_min) : '',
        duration: storedInput(s.duration_s),
        distance: storedInput(s.distance_m),
      })),
    })),
  };
}

export function NewWorkoutPage() {
  const search = useSearch({ from: '/fitness/workouts/new' });
  const date = search.date ?? today();
  const routine = useQuery({
    queryKey: ['fitness', 'routine', search.routine],
    queryFn: () =>
      unwrap(api.GET('/fitness/v1/routines/{id}', { params: { path: { id: search.routine! } } })),
    enabled: !!search.routine,
  });
  const lookup = useExerciseLookup(routine.data?.exercises.map((e) => e.exercise_id) ?? []);
  const [shown, setShown] = useState(false);
  if (search.routine && routine.isPending) return <OrbLoader message="Loading the routine…" />;
  if (routine.isError) return <p className="error">{routine.error.message}</p>;
  // A failed lookup (a deleted exercise) is settled too: the grid shows it by id. Once the
  // editor is up it stays up (it holds the draft).
  const ready = !routine.data || routine.data.exercises.every((e) => lookup.settled(e.exercise_id));
  if (ready && !shown) setShown(true);
  if (!ready && !shown) return <OrbLoader message="Loading the routine…" />;
  const initial: Draft = routine.data
    ? draftFromRoutine(routine.data, lookup.exercises, date)
    : { title: 'Workout', date, start: '18:00', minutes: '60', notes: '', routine_id: null, exercises: [] };
  return (
    <WorkoutEditor
      heading="Add past workout"
      initial={initial}
      scheduleSlot={routine.data && search.slot !== undefined ? scheduleSlotText(search.slot) : undefined}
    />
  );
}

export function EditWorkoutPage() {
  const { id } = useParams({ from: '/fitness/workouts/$id/edit' });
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
      initial={draftFromWorkout(workout.data)}
      scheduleSlot={workout.data.schedule_slot}
      gymId={workout.data.gym_id ?? null}
    />
  );
}

function WorkoutEditor({
  heading,
  id,
  initial,
  scheduleSlot,
  gymId,
}: {
  heading: string;
  id?: string;
  initial: Draft;
  scheduleSlot?: string | null;
  /** The gym the workout was done at; the plate lines use it (a new workout: the active gym). */
  gymId?: string | null;
}) {
  const units = useUnits();
  const gym = useGymFor(gymId, { isNew: !id });
  const navigate = useNavigate();
  const invalidate = useInvalidateFitness();
  const [draft, setDraft] = useState<Draft>(initial);
  const [picking, setPicking] = useState<{ swap?: string } | null>(null);
  const [removed, setRemoved] = useState<{
    exercise: DraftExercise;
    index: number;
    /** Its superset partners, relinked on undo. */
    partners: string[];
  } | null>(null);
  const [workoutId] = useState(() => id ?? newId());
  const lookup = useExerciseLookup(draft.exercises.map((e) => e.exercise_id));

  /** The exercise's type: picked here, or from the library; null while unknown. */
  const typeOf = (e: DraftExercise): ExerciseType | null =>
    e.type ?? lookup.exercises.get(e.exercise_id)?.type ?? null;
  const titleOf = (e: DraftExercise) =>
    e.title ?? lookup.exercises.get(e.exercise_id)?.title ?? e.exercise_id;
  // Saving waits for every type: fields are kept or cleared by it. A failed lookup is settled
  // (its fields go back as stored).
  const typesPending = draft.exercises.some((e) => typeOf(e) === null && !lookup.settled(e.exercise_id));
  const unresolved = draft.exercises.filter((e) => typeOf(e) === null && lookup.settled(e.exercise_id));

  const setExercise = (key: string, f: (e: DraftExercise) => DraftExercise) =>
    setDraft((d) => ({ ...d, exercises: d.exercises.map((e) => (e.key === key ? f(e) : e)) }));
  const setSet = (ex: string, key: string, patch: Partial<DraftSet>) =>
    setExercise(ex, (e) => ({ ...e, sets: e.sets.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));

  const timing = () => {
    const o = draft.origin;
    const minutes = num(draft.minutes);
    // An existing start stays exactly as stored unless the date or time changed.
    const moved = !o || draft.date !== o.date || draft.start !== o.start;
    const started = moved ? localInstant(draft.date, draft.start).toISOString() : o.started_at;
    let ended: string | null;
    if (o && draft.minutes === o.minutes)
      // Same length as before, to the second (the field shows whole minutes).
      ended =
        o.ended_at == null
          ? null
          : new Date(Date.parse(started) + Date.parse(o.ended_at) - Date.parse(o.started_at)).toISOString();
    else ended = minutes != null ? new Date(Date.parse(started) + minutes * 60_000).toISOString() : null;
    return { started, ended };
  };

  const save = useMutation({
    mutationFn: () => {
      const { started, ended } = timing();
      const body: Schemas['CreateFitWorkout'] = {
        id: workoutId,
        title: draft.title.trim() || 'Workout',
        notes: draft.notes.trim() || null,
        local_date: draft.date,
        started_at: started,
        ended_at: ended,
        routine_id: draft.routine_id,
        // A new workout is at the gym its plate lines showed (the active one); an edit keeps its own.
        ...(id ? {} : { gym_id: gym?.id ?? null }),
        ...(scheduleSlot !== undefined ? { schedule_slot: scheduleSlot } : {}),
        exercises: draft.exercises.map((e) => {
          const type = typeOf(e);
          // An unknown type (its exercise couldn't be read): every value goes back as it is.
          const f = type ? setFields(type) : null;
          return {
            ...(e.id ? { id: e.id } : {}),
            exercise_id: e.exercise_id,
            ...(e.title != null ? { exercise_title: e.title } : {}),
            superset_group: e.superset_group,
            substituted_for: e.substituted_for,
            notes: e.notes.trim() || null,
            sets: e.sets.map((s) => ({
              ...(s.id ? { id: s.id } : {}),
              type: s.type,
              weight_kg:
                !f || f.weight
                  ? inputValue(s.weight, (t) => {
                      const w = num(t);
                      return w == null ? null : displayToKg(w, units.unit_weight);
                    })
                  : null,
              reps: !f || f.reps ? int(s.reps) : null,
              duration_s: !f || f.duration ? inputValue(s.duration, parseClock) : null,
              distance_m:
                !f || f.distance
                  ? inputValue(s.distance, (t) => {
                      const d = num(t);
                      return d == null
                        ? null
                        : isShort(type)
                          ? d
                          : displayDistanceToMeters(d, units.unit_distance);
                    })
                  : null,
              rpe: num(s.rpe),
              rir: int(s.rir),
              ...s.kept,
            })),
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
    setDraft((d) => ({ ...d, exercises: toggleSupersetAt(d.exercises, index) }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typesPending) save.mutate();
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
          const type = typeOf(e);
          const title = titleOf(e);
          const f = setFields(type ?? 'weight_reps');
          const linked =
            i > 0 && e.superset_group != null && e.superset_group === draft.exercises[i - 1]!.superset_group;
          return (
            <section key={e.key} data-testid="editor-exercise">
              <div className="exercise-head">
                <h2 className="section-header grow">
                  {e.superset_group != null && <span className="badge">Superset {e.superset_group + 1}</span>}{' '}
                  {title}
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
                  aria-label={`Remove ${title}`}
                  onClick={() => {
                    setRemoved({
                      exercise: e,
                      index: i,
                      partners:
                        e.superset_group == null
                          ? []
                          : draft.exercises
                              .filter((x) => x.key !== e.key && x.superset_group === e.superset_group)
                              .map((x) => x.key),
                    });
                    setDraft((d) => ({
                      ...d,
                      exercises: dropLoneSupersets(d.exercises.filter((x) => x.key !== e.key)),
                    }));
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
              <div className="card">
                <div className="set-grid" role="table" aria-label={`${title} sets`}>
                  <div className="set-grid-row head secondary small" role="row">
                    <span role="columnheader">Set</span>
                    {f.weight && <span role="columnheader">{massLabel(units.unit_weight)}</span>}
                    {f.reps && <span role="columnheader">Reps</span>}
                    {f.distance && (
                      <span role="columnheader">
                        {isShort(type) ? 'm' : distanceLabel(units.unit_distance)}
                      </span>
                    )}
                    {f.duration && <span role="columnheader">Time</span>}
                    <span role="columnheader">RPE</span>
                    <span role="columnheader">RIR</span>
                    <span role="columnheader" />
                  </div>
                  {e.sets.map((s, n) => (
                    <Fragment key={s.key}>
                      <div className="set-grid-row" role="row">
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
                            value={inputText(s.weight, (kg) => weightInput(kg, units.unit_weight))}
                            onChange={(x) =>
                              setSet(e.key, s.key, { weight: { ...s.weight, text: x.target.value } })
                            }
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
                            value={inputText(s.distance, (m) =>
                              round3(isShort(type) ? m : metersToDisplayDistance(m, units.unit_distance)),
                            )}
                            onChange={(x) =>
                              setSet(e.key, s.key, { distance: { ...s.distance, text: x.target.value } })
                            }
                          />
                        )}
                        {f.duration && (
                          <input
                            className="input compact"
                            placeholder="m:ss"
                            aria-label={`Set ${n + 1} time`}
                            value={inputText(s.duration, fmtClock)}
                            onChange={(x) =>
                              setSet(e.key, s.key, { duration: { ...s.duration, text: x.target.value } })
                            }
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
                        <select
                          className="input compact"
                          aria-label={`Set ${n + 1} RIR`}
                          value={s.rir}
                          onChange={(x) => setSet(e.key, s.key, { rir: x.target.value })}
                        >
                          <option value="">–</option>
                          {RIR_VALUES.map((r) => (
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
                      {f.weight &&
                        (() => {
                          // How to load it at the gym: the weight typed, else the set's target.
                          const typed = inputValue(s.weight, (t) => {
                            const w = num(t);
                            return w == null ? null : displayToKg(w, units.unit_weight);
                          });
                          const line = setPlates(
                            gym,
                            lookup.exercises.get(e.exercise_id),
                            typed ?? s.kept.target_weight_kg,
                          );
                          return (
                            line && (
                              <div className="set-plates secondary small" data-testid="set-plates">
                                {line}
                              </div>
                            )
                          );
                        })()}
                    </Fragment>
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
                        // A copy of the last set, without its id, targets or completion.
                        sets: [
                          ...x.sets,
                          last ? { ...last, key: newId(), id: undefined, kept: NOTHING_KEPT } : emptySet(),
                        ],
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
              <span className="grow">Removed {titleOf(removed.exercise)}</span>
              <button
                className="button plain"
                type="button"
                onClick={() => {
                  setDraft((d) => {
                    const xs = [...d.exercises];
                    xs.splice(Math.min(removed.index, xs.length), 0, removed.exercise);
                    const g = removed.exercise.superset_group;
                    return {
                      ...d,
                      exercises: xs.map((x) =>
                        removed.partners.includes(x.key) && x.superset_group == null
                          ? { ...x, superset_group: g }
                          : x,
                      ),
                    };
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
        {unresolved.length > 0 && (
          <p className="error" role="status">
            Couldn’t load {unresolved.map(titleOf).join(', ')}. Their sets are saved as they are.
          </p>
        )}
        {save.isError && <p className="error">{save.error.message}</p>}
        <p>
          <button
            className="button wide"
            type="submit"
            disabled={save.isPending || !draft.date || typesPending}
          >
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
