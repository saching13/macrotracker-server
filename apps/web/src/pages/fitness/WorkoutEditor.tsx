import {
  type ExerciseType,
  RIR_MAX,
  RPE_VALUES,
  scheduleSlotText,
  type SetType,
} from '@macrotracker/shared/fitness';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { Fragment, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { today } from '../../format';
import {
  AppButton,
  Editor,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  Page,
  Section,
  Sheet,
  useLeave,
} from '../../ui';
import {
  dropLoneSupersets,
  type FitExercise,
  moveItem,
  parseDecimal,
  parseWhole,
  setFields,
  setNames,
  type StoredInput,
  storedInput,
  supersetNumbers,
  toggleSupersetAt,
  unreadable,
  useExerciseLookup,
  useInvalidateFitness,
  useUnits,
  readNow,
} from './common';
import { ExercisePicker } from './ExercisePicker';
import { setPlates, useGymFor } from './Gyms';
import {
  badMeasures,
  CellInput,
  CellSelect,
  distanceM,
  durationS,
  ExerciseHead,
  exerciseItems,
  focusUnreadable,
  SetCell,
  SetMenu,
  SetTable,
  UNREADABLE,
  useFocusNext,
  ValueCells,
  valueHeaders,
  weightKg,
} from './SetTable';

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

const RIR_VALUES = Array.from({ length: RIR_MAX + 1 }, (_, i) => i);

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
    refetchOnMount: 'always',
  });
  const plan = readNow(routine);
  const lookup = useExerciseLookup(plan?.exercises.map((e) => e.exercise_id) ?? []);
  const [shown, setShown] = useState(false);
  // A failed lookup (a deleted exercise) is settled too: the grid shows it by id. Once the
  // editor is up it stays up (it holds the draft).
  const ready = !search.routine || (plan?.exercises.every((e) => lookup.settled(e.exercise_id)) ?? false);
  if (ready && !shown) setShown(true);
  if (!ready && !shown) return <Waiting title="Log Workout" error={routine.error} />;
  const initial: Draft = plan
    ? draftFromRoutine(plan, lookup.exercises, date)
    : { title: 'Workout', date, start: '18:00', minutes: '60', notes: '', routine_id: null, exercises: [] };
  return (
    <WorkoutEditor
      heading="Log Workout"
      initial={initial}
      scheduleSlot={plan && search.slot !== undefined ? scheduleSlotText(search.slot) : undefined}
    />
  );
}

export function EditWorkoutPage() {
  const { id } = useParams({ from: '/fitness/workouts/$id/edit' });
  const workout = useQuery({
    queryKey: ['fitness', 'workout', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/workouts/{id}', { params: { path: { id } } })),
    refetchOnMount: 'always',
  });
  const stored = readNow(workout);
  // A failed refresh must not take the draft away.
  if (!stored) return <Waiting title="Edit Workout" error={workout.error} />;
  return (
    <WorkoutEditor
      key={id}
      heading="Edit Workout"
      id={id}
      initial={draftFromWorkout(stored)}
      scheduleSlot={stored.schedule_slot}
      gymId={stored.gym_id ?? null}
    />
  );
}

/** An editor's page until what it edits is there, or why it isn't. */
function Waiting({ title, error }: { title: string; error: Error | null }) {
  return (
    <Page title={title} back={{ to: '/fitness', label: 'Workout' }}>
      {error ? <ErrorText error={error} /> : <Loading />}
    </Page>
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
  const leave = useLeave('/fitness/workouts/$id', { id: id ?? '' });
  const invalidate = useInvalidateFitness();
  const focusNext = useFocusNext();
  const [base] = useState(initial);
  const [draft, setDraft] = useState(base);
  const [tried, setTried] = useState(false);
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

  const badMinutes = unreadable(draft.minutes, parseDecimal);
  const badDate = draft.date > today() && draft.date !== draft.origin?.date;
  const badReps = (e: DraftExercise, s: DraftSet) =>
    setFields(typeOf(e) ?? 'weight_reps').reps && unreadable(s.reps, parseWhole);
  const firstBad = draft.exercises.find((e) =>
    e.sets.some((s) => badReps(e, s) || badMeasures(s, typeOf(e))),
  )?.key;

  const timing = () => {
    const o = draft.origin;
    const minutes = parseDecimal(draft.minutes);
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
              weight_kg: !f || f.weight ? weightKg(s.weight, units) : null,
              reps: !f || f.reps ? parseWhole(s.reps) : null,
              duration_s: !f || f.duration ? durationS(s.duration) : null,
              distance_m: !f || f.distance ? distanceM(s.distance, type, units) : null,
              rpe: parseDecimal(s.rpe),
              rir: parseWhole(s.rir),
              ...s.kept,
            })),
          };
        }),
      };
      return unwrap(api.POST('/fitness/v1/workouts', { body }));
    },
    onSuccess: invalidate,
  });
  const onSave = () => {
    if (badMinutes || badDate || firstBad) {
      setTried(true);
      focusUnreadable();
      return;
    }
    save.mutate(undefined, {
      onSuccess: (w) =>
        id
          ? leave()
          : void navigate({
              to: '/fitness/workouts/$id',
              params: { id: w.id },
              replace: true,
              ignoreBlocker: true,
            }),
    });
  };

  const pick = (x: FitExercise) => {
    if (picking?.swap) {
      setExercise(picking.swap, (e) => {
        const planned = e.substituted_for ?? e.exercise_id;
        return {
          ...e,
          exercise_id: x.id,
          title: x.title,
          type: x.type,
          substituted_for: x.id === planned ? null : planned,
        };
      });
    } else {
      const set = emptySet();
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
            sets: [set],
          },
        ],
      }));
      focusNext(`[data-set="${set.key}"] [data-cell]`);
    }
    setPicking(null);
  };

  const head = (key: string) => `[data-exercise="${key}"] .exercise-title button`;
  const remove = (e: DraftExercise, index: number) => {
    setRemoved({
      exercise: e,
      index,
      partners:
        e.superset_group == null
          ? []
          : draft.exercises
              .filter((x) => x.key !== e.key && x.superset_group === e.superset_group)
              .map((x) => x.key),
    });
    setDraft((d) => ({ ...d, exercises: dropLoneSupersets(d.exercises.filter((x) => x.key !== e.key)) }));
    focusNext('.undo-bar button');
  };
  const undo = () => {
    if (!removed) return;
    setDraft((d) => {
      const xs = [...d.exercises];
      xs.splice(Math.min(removed.index, xs.length), 0, removed.exercise);
      const was = removed.exercise.superset_group;
      const partner = (x: DraftExercise) => removed.partners.includes(x.key);
      // Its number may have gone to another superset since: then it and its partners get a new one.
      const inIt = d.exercises.filter((x) => x.superset_group !== null && x.superset_group === was);
      const g =
        inIt.length > 0 && !inIt.some(partner)
          ? Math.max(...d.exercises.map((x) => x.superset_group ?? 0)) + 1
          : was;
      return {
        ...d,
        exercises: dropLoneSupersets(
          xs.map((x) =>
            x.key === removed.exercise.key || (partner(x) && x.superset_group == null)
              ? { ...x, superset_group: g }
              : x,
          ),
        ),
      };
    });
    setRemoved(null);
    focusNext(head(removed.exercise.key));
  };
  /** Adds a copy of a set after `at` (the last one for Add Set), without its id, targets or completion. */
  const addSet = (e: DraftExercise, at = e.sets.length - 1) => {
    const from = e.sets[at];
    const set = from ? { ...from, key: newId(), id: undefined, kept: NOTHING_KEPT } : emptySet();
    setExercise(e.key, (x) => ({ ...x, sets: [...x.sets.slice(0, at + 1), set, ...x.sets.slice(at + 1)] }));
    focusNext(`[data-set="${set.key}"] [data-cell]`);
  };

  const supersets = supersetNumbers(draft.exercises);
  return (
    <>
      <Editor
        title={heading}
        dirty={JSON.stringify(draft) !== JSON.stringify(base)}
        canSave={!!draft.date && !typesPending}
        busy={save.isPending}
        onSave={onSave}
        cancelTo={id ? '/fitness/workouts/$id' : '/fitness'}
        cancelParams={{ id: id ?? '' }}
        error={save.error}
      >
        <div className="editor-columns">
          <div>
            <Section>
              <FieldRow
                label="Title"
                value={draft.title}
                maxLength={200}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
              <FieldRow
                label="Date"
                type="date"
                value={draft.date}
                max={today()}
                aria-invalid={badDate || undefined}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              />
              <FieldRow
                label="Start"
                type="time"
                value={draft.start}
                onChange={(e) => setDraft({ ...draft, start: e.target.value })}
              />
              <FieldRow
                label="Minutes"
                suffix="min"
                inputMode="decimal"
                value={draft.minutes}
                aria-invalid={badMinutes || undefined}
                onChange={(e) => setDraft({ ...draft, minutes: e.target.value })}
              />
              <textarea
                className="text-area"
                aria-label="Notes"
                placeholder="Notes"
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </Section>
            {tried && (badMinutes || badDate) && (
              <ErrorText error={badDate ? 'A workout can’t be on a later day than today.' : UNREADABLE} />
            )}
          </div>
          <div>
            {draft.exercises.map((e, i) => {
              const type = typeOf(e);
              const title = titleOf(e);
              const names = setNames(e.sets);
              const headers = [...valueHeaders(type, units), 'RPE', 'RIR'];
              return (
                <section key={e.key} data-testid="editor-exercise" data-exercise={e.key}>
                  <ExerciseHead
                    title={title}
                    superset={e.superset_group === null ? null : supersets.get(e.superset_group)!}
                    items={exerciseItems(draft.exercises, i, {
                      swap: () => setPicking({ swap: e.key }),
                      move: (by) => {
                        setDraft((d) => ({
                          ...d,
                          exercises: moveItem(
                            d.exercises,
                            d.exercises.findIndex((x) => x.key === e.key),
                            by,
                          ),
                        }));
                        focusNext(head(e.key));
                      },
                      superset: () =>
                        setDraft((d) => ({
                          ...d,
                          exercises: toggleSupersetAt(
                            d.exercises,
                            d.exercises.findIndex((x) => x.key === e.key),
                          ),
                        })),
                      remove: () => remove(e, i),
                    })}
                  />
                  <div className="list">
                    <SetTable label={`${title} Sets`} headers={headers} onAdd={() => addSet(e)}>
                      {e.sets.map((s, n) => {
                        const { name, tag } = names[n]!;
                        const plates =
                          setFields(type ?? 'weight_reps').weight &&
                          setPlates(
                            gym,
                            lookup.exercises.get(e.exercise_id),
                            // How to load it at the gym: the weight typed, else the set's target.
                            weightKg(s.weight, units) ?? s.kept.target_weight_kg,
                          );
                        return (
                          <Fragment key={s.key}>
                            <tr data-set={s.key}>
                              <SetCell>
                                <SetMenu
                                  name={name}
                                  tag={tag}
                                  type={s.type}
                                  onType={(t) => setSet(e.key, s.key, { type: t })}
                                  onCopy={() => addSet(e, n)}
                                  onDelete={() => {
                                    setExercise(e.key, (x) => ({
                                      ...x,
                                      sets: x.sets.filter((y) => y.key !== s.key),
                                    }));
                                    focusNext(`[data-exercise="${e.key}"] [data-add-set] button`);
                                  }}
                                />
                              </SetCell>
                              <ValueCells
                                name={name}
                                type={type}
                                units={units}
                                set={s}
                                onChange={(patch) => setSet(e.key, s.key, patch)}
                                reps={
                                  <CellInput
                                    label={`${name} reps`}
                                    inputMode="numeric"
                                    value={s.reps}
                                    bad={badReps(e, s)}
                                    onChange={(reps) => setSet(e.key, s.key, { reps })}
                                  />
                                }
                              />
                              <SetCell header="RPE">
                                <CellSelect
                                  label={`${name} RPE`}
                                  value={s.rpe}
                                  options={RPE_VALUES}
                                  onChange={(rpe) => setSet(e.key, s.key, { rpe })}
                                />
                              </SetCell>
                              <SetCell header="RIR">
                                <CellSelect
                                  label={`${name} RIR`}
                                  value={s.rir}
                                  options={RIR_VALUES}
                                  onChange={(rir) => setSet(e.key, s.key, { rir })}
                                />
                              </SetCell>
                            </tr>
                            {plates && (
                              <tr className="set-extra">
                                <td colSpan={headers.length + 1} data-testid="set-plates">
                                  {plates}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </SetTable>
                    <textarea
                      className="text-area note-area"
                      rows={1}
                      aria-label={`${title} note`}
                      placeholder="Note"
                      value={e.notes}
                      onChange={(x) => {
                        const notes = x.target.value;
                        setExercise(e.key, (y) => ({ ...y, notes }));
                      }}
                    />
                  </div>
                  {tried && firstBad === e.key && !badMinutes && !badDate && <ErrorText error={UNREADABLE} />}
                </section>
              );
            })}
            <Section>
              <ListRow title="Add Exercise" action onPress={() => setPicking({})} />
            </Section>
            {unresolved.length > 0 && (
              <p className="note" role="status">
                Couldn’t load {unresolved.map(titleOf).join(', ')}. Their sets are saved as they are.
              </p>
            )}
            {removed && (
              <div className="undo-bar" role="status">
                <span>Removed {titleOf(removed.exercise)}</span>
                <AppButton kind="plain" onClick={undo}>
                  Undo
                </AppButton>
              </div>
            )}
          </div>
        </div>
      </Editor>
      {picking && (
        <Sheet title={picking.swap ? 'Swap Exercise' : 'Add Exercise'} onClose={() => setPicking(null)}>
          <ExercisePicker onPick={pick} />
        </Sheet>
      )}
    </>
  );
}
