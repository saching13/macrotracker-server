import {
  type ExerciseType,
  INCREMENT_UNITS,
  PROGRESSION_RULES,
  RPE_VALUES,
  type SetType,
} from '@macrotracker/shared/fitness';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useParams, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { Icon } from '../../components/ui';
import {
  Editor,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  Page,
  PickerRow,
  Section,
  Sheet,
  useConfirm,
  useLeave,
} from '../../ui';
import {
  dropLoneSupersets,
  type FitExercise,
  type FitSettings,
  fmtClock,
  moduleOn,
  moveItem,
  clockText,
  parseClock,
  readNow,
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
} from './common';
import { ExercisePicker } from './ExercisePicker';
import { foldersQuery, useRoutines } from './routines';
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

type Progression = NonNullable<Schemas['FitRoutineExercise']['progression']>;

const RULE_NAMES: Record<Progression['rule'], string> = {
  linear: 'Linear',
  greyskull: 'GreySkull',
  double: 'Double',
  triple: 'Triple',
  time: 'Time',
};

/*
 * Values are typed in the user's units and saved in metric; values the user
 * didn't touch go back exactly as stored (see StoredInput). Saving replaces
 * the whole routine, so columns without an input (the RIR target) are
 * carried through.
 */
interface DraftSet {
  key: string;
  id?: string;
  type: SetType;
  reps_min: string;
  reps_max: string;
  /** kg */
  weight: StoredInput;
  /** seconds */
  duration: StoredInput;
  /** meters */
  distance: StoredInput;
  rpe: string;
  rir_target: number | null;
}
/** The numbers as typed. */
interface DraftProgression {
  rule: Progression['rule'];
  unit: Progression['increment_unit'];
  increment: string;
  stalls: string;
  deload: string;
}
interface DraftExercise {
  key: string;
  id?: string;
  exercise_id: string;
  alternates: string[];
  superset_group: number | null;
  /** seconds */
  rest: StoredInput;
  notes: string;
  progression: DraftProgression | null;
  sets: DraftSet[];
}
interface Draft {
  title: string;
  folder_id: string | null;
  notes: string;
  exercises: DraftExercise[];
}

const newSet = (): DraftSet => ({
  key: newId(),
  type: 'normal',
  reps_min: '8',
  reps_max: '12',
  weight: storedInput(null),
  duration: storedInput(null),
  distance: storedInput(null),
  rpe: '',
  rir_target: null,
});

const progressionDraft = (p: Progression): DraftProgression => ({
  rule: p.rule,
  unit: p.increment_unit,
  increment: String(p.increment),
  stalls: String(p.stall_limit),
  deload: String(p.deload_percent),
});
const between = (text: string, parse: (t: string) => number | null, min: number, max: number) => {
  const n = parse(text);
  return n !== null && n >= min && n <= max;
};
/** Which of a progression's numbers can't be used. */
const badProgression = (p: DraftProgression) => ({
  increment: !between(p.increment, parseDecimal, 0.001, 1000),
  stalls: !between(p.stalls, parseWhole, 1, 20),
  deload: !between(p.deload, parseDecimal, 0, 50),
});

function toDraft(r: Schemas['FitRoutine']): Draft {
  return {
    title: r.title,
    folder_id: r.folder_id,
    notes: r.notes ?? '',
    exercises: r.exercises
      .slice()
      .sort((a, b) => a.position - b.position)
      .map((e) => ({
        key: e.id,
        id: e.id,
        exercise_id: e.exercise_id,
        alternates: e.alternates,
        superset_group: e.superset_group,
        rest: storedInput(e.rest_seconds),
        notes: e.notes ?? '',
        progression: e.progression && progressionDraft(e.progression),
        sets: e.sets
          .slice()
          .sort((a, b) => a.position - b.position)
          .map((s) => ({
            key: s.id,
            id: s.id,
            type: s.type,
            reps_min: s.reps_min == null ? '' : String(s.reps_min),
            reps_max: s.reps_max == null ? '' : String(s.reps_max),
            weight: storedInput(s.weight_kg),
            duration: storedInput(s.duration_s),
            distance: storedInput(s.distance_m),
            rpe: s.rpe_target == null ? '' : String(s.rpe_target),
            rir_target: s.rir_target,
          })),
      })),
  };
}

export function NewRoutinePage() {
  const { folder } = useSearch({ from: '/fitness/routines/new' });
  return <RoutineEditor initial={{ title: '', folder_id: folder ?? null, notes: '', exercises: [] }} />;
}

export function EditRoutinePage() {
  const { id } = useParams({ from: '/fitness/routines/$id' });
  const routine = useQuery({
    queryKey: ['fitness', 'routine', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/routines/{id}', { params: { path: { id } } })),
    refetchOnMount: 'always',
  });
  const stored = readNow(routine);
  // A failed refresh must not take the draft away.
  if (!stored) {
    return (
      <Page title="Edit Routine" back={{ to: '/fitness', label: 'Workout' }}>
        {routine.isError ? <ErrorText error={routine.error} /> : <Loading />}
      </Page>
    );
  }
  return <RoutineEditor key={id} id={id} initial={toDraft(stored)} position={stored.position} />;
}

function defaultProgression(units: FitSettings, type: ExerciseType | null): Progression {
  return {
    rule: type === 'duration' ? 'time' : 'double',
    increment: type === 'duration' ? 10 : units.unit_weight === 'lb' ? 5 : 2.5,
    increment_unit: type === 'duration' ? 's' : units.unit_weight,
    stall_limit: 3,
    deload_percent: 10,
  };
}

function RoutineEditor({ id, initial, position }: { id?: string; initial: Draft; position?: number }) {
  const units = useUnits();
  const confirm = useConfirm();
  const leave = useLeave('/fitness');
  const invalidate = useInvalidateFitness();
  const focusNext = useFocusNext();
  const [base] = useState(initial);
  const [draft, setDraft] = useState(base);
  const [tried, setTried] = useState(false);
  const [routineId] = useState(() => id ?? newId());
  const [picking, setPicking] = useState<{ backupFor?: string; replace?: string } | null>(null);
  const lookup = useExerciseLookup(draft.exercises.flatMap((e) => [e.exercise_id, ...e.alternates]));
  const library = lookup.exercises;
  const typeOf = (e: DraftExercise): ExerciseType | null => library.get(e.exercise_id)?.type ?? null;
  const titleOf = (id: string) => library.get(id)?.title ?? (lookup.settled(id) ? id : '…');
  // Saving waits for every type: fields are kept or cleared by it. A failed lookup is settled
  // (its sets go back as stored).
  const typesPending = draft.exercises.some((e) => typeOf(e) === null && !lookup.settled(e.exercise_id));
  const folders = useQuery({ ...foldersQuery, refetchOnMount: 'always' });
  const folderList = folders.data?.folders ?? [];
  const routines = useRoutines();
  // The server refuses a folder that's gone. Until the folders have been read, it goes back as it was.
  const folderId =
    readNow(folders) && !folderList.some((f) => f.id === draft.folder_id) ? null : draft.folder_id;
  // Last in a folder it's moved to, as from the Workout page.
  const place =
    draft.folder_id === base.folder_id
      ? position
      : Math.max(
          -1,
          ...(routines.data?.routines ?? [])
            .filter((r) => r.folder_id === folderId && r.id !== id)
            .map((r) => r.position),
        ) + 1;

  const setExercise = (key: string, f: (e: DraftExercise) => DraftExercise) =>
    setDraft((d) => ({ ...d, exercises: d.exercises.map((e) => (e.key === key ? f(e) : e)) }));
  const setSet = (ex: string, key: string, patch: Partial<DraftSet>) =>
    setExercise(ex, (e) => ({ ...e, sets: e.sets.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));

  const badRange = (s: DraftSet) => {
    const [from, to] = [parseWhole(s.reps_min), parseWhole(s.reps_max)];
    return from !== null && to !== null && from > to;
  };
  const takesReps = (e: DraftExercise) => setFields(typeOf(e) ?? 'weight_reps').reps;
  const firstBad = draft.exercises.find(
    (e) =>
      unreadable(e.rest.text, parseClock) ||
      (e.progression && Object.values(badProgression(e.progression)).some(Boolean)) ||
      e.sets.some(
        (s) =>
          badMeasures(s, typeOf(e)) ||
          (takesReps(e) &&
            (badRange(s) || unreadable(s.reps_min, parseWhole) || unreadable(s.reps_max, parseWhole))),
      ),
  )?.key;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: draft.title.trim(),
        folder_id: folderId,
        notes: draft.notes.trim() || null,
        ...(position !== undefined ? { position: place } : {}),
        exercises: draft.exercises.map((e) => {
          const type = typeOf(e);
          // An unknown type (its exercise couldn't be read): every value goes back as it is.
          const f = type ? setFields(type) : null;
          const p = e.progression;
          const rest = durationS(e.rest);
          return {
            ...(e.id ? { id: e.id } : {}),
            exercise_id: e.exercise_id,
            alternates: e.alternates,
            superset_group: e.superset_group,
            rest_seconds: rest === null ? null : Math.round(rest),
            notes: e.notes.trim() || null,
            progression: p && {
              rule: p.rule,
              increment: parseDecimal(p.increment)!,
              increment_unit: p.unit,
              stall_limit: parseWhole(p.stalls)!,
              deload_percent: parseDecimal(p.deload)!,
            },
            sets: e.sets.map((s) => ({
              ...(s.id ? { id: s.id } : {}),
              type: s.type,
              reps_min: !f || f.reps ? parseWhole(s.reps_min) : null,
              reps_max: !f || f.reps ? parseWhole(s.reps_max) : null,
              weight_kg: !f || f.weight ? weightKg(s.weight, units) : null,
              duration_s: !f || f.duration ? durationS(s.duration) : null,
              distance_m: !f || f.distance ? distanceM(s.distance, type, units) : null,
              rpe_target: parseDecimal(s.rpe),
              rir_target: s.rir_target,
            })),
          };
        }),
      };
      return id
        ? unwrap(api.PUT('/fitness/v1/routines/{id}', { params: { path: { id } }, body }))
        : unwrap(api.POST('/fitness/v1/routines', { body: { ...body, id: routineId } }));
    },
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/fitness/v1/routines/{id}', { params: { path: { id: id! } } })),
    onSuccess: invalidate,
  });
  const onSave = () => {
    if (firstBad) {
      setTried(true);
      focusUnreadable();
      return;
    }
    remove.reset();
    save.mutate(undefined, { onSuccess: leave });
  };
  const onDelete = async () => {
    const yes = await confirm({
      title: `Delete “${base.title}”?`,
      message: 'Workouts done from it are kept.',
      action: 'Delete Routine',
      destructive: true,
    });
    if (!yes) return;
    save.reset();
    remove.mutate(undefined, { onSuccess: leave });
  };

  const pick = (x: FitExercise) => {
    const { backupFor, replace } = picking ?? {};
    if (backupFor) {
      setExercise(backupFor, (e) =>
        e.alternates.includes(x.id) || e.exercise_id === x.id
          ? e
          : { ...e, alternates: [...e.alternates, x.id] },
      );
    } else if (replace) {
      setExercise(replace, (e) => ({
        ...e,
        exercise_id: x.id,
        alternates: e.alternates.filter((a) => a !== x.id),
      }));
    } else {
      const sets = [newSet(), newSet(), newSet()];
      setDraft((d) => ({
        ...d,
        exercises: [
          ...d.exercises,
          {
            key: newId(),
            exercise_id: x.id,
            alternates: [],
            superset_group: null,
            rest: storedInput(units.default_rest_seconds),
            notes: '',
            progression: null,
            sets,
          },
        ],
      }));
      focusNext(`[data-set="${sets[0]!.key}"] [data-cell]`);
    }
    setPicking(null);
  };

  const addSet = (e: DraftExercise, at = e.sets.length - 1) => {
    const from = e.sets[at];
    const set = from ? { ...from, key: newId(), id: undefined } : newSet();
    setExercise(e.key, (x) => ({ ...x, sets: [...x.sets.slice(0, at + 1), set, ...x.sets.slice(at + 1)] }));
    focusNext(`[data-set="${set.key}"] [data-cell]`);
  };

  const supersets = supersetNumbers(draft.exercises);
  return (
    <>
      <Editor
        title={id ? 'Edit Routine' : 'New Routine'}
        dirty={JSON.stringify(draft) !== JSON.stringify(base)}
        canSave={!!draft.title.trim() && !typesPending && !remove.isPending}
        busy={save.isPending}
        onSave={onSave}
        cancelTo="/fitness"
        error={save.error ?? remove.error}
      >
        <div className="editor-columns">
          <div>
            <Section>
              <FieldRow
                label="Routine Name"
                value={draft.title}
                maxLength={200}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
              <PickerRow
                title="Folder"
                value={folderList.some((f) => f.id === draft.folder_id) ? draft.folder_id! : ''}
                options={[
                  { value: '', label: 'None' },
                  ...folderList.map((f) => ({ value: f.id, label: f.title })),
                ]}
                onChange={(f) => setDraft({ ...draft, folder_id: f || null })}
              />
              <textarea
                className="text-area"
                aria-label="Notes"
                placeholder="Notes"
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </Section>
          </div>
          <div>
            {draft.exercises.map((e, i) => {
              const type = typeOf(e);
              const title = titleOf(e.exercise_id);
              const names = setNames(e.sets);
              return (
                <section key={e.key} data-testid="routine-exercise" data-exercise={e.key}>
                  <ExerciseHead
                    title={title}
                    superset={e.superset_group === null ? null : supersets.get(e.superset_group)!}
                    items={exerciseItems(draft.exercises, i, {
                      swap: () => setPicking({ replace: e.key }),
                      swapLabel: 'Replace',
                      move: (by) => {
                        setDraft((d) => ({
                          ...d,
                          exercises: moveItem(
                            d.exercises,
                            d.exercises.findIndex((x) => x.key === e.key),
                            by,
                          ),
                        }));
                        focusNext(`[data-exercise="${e.key}"] .exercise-title button`);
                      },
                      superset: () =>
                        setDraft((d) => ({
                          ...d,
                          exercises: toggleSupersetAt(
                            d.exercises,
                            d.exercises.findIndex((x) => x.key === e.key),
                          ),
                        })),
                      remove: () => {
                        setDraft((d) => ({
                          ...d,
                          exercises: dropLoneSupersets(d.exercises.filter((x) => x.key !== e.key)),
                        }));
                        focusNext('[data-testid="routine-exercise"] .exercise-title button', 'main h1');
                      },
                    })}
                  />
                  <div className="list">
                    <SetTable
                      label={`${title} Sets`}
                      headers={[...valueHeaders(type, units), 'RPE']}
                      onAdd={() => addSet(e)}
                    >
                      {e.sets.map((s, n) => {
                        const { name, tag } = names[n]!;
                        return (
                          <tr key={s.key} data-set={s.key}>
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
                                <span className="rep-range">
                                  <CellInput
                                    label={`${name} reps from`}
                                    inputMode="numeric"
                                    value={s.reps_min}
                                    bad={badRange(s) || unreadable(s.reps_min, parseWhole)}
                                    onChange={(reps_min) => setSet(e.key, s.key, { reps_min })}
                                  />
                                  –
                                  <CellInput
                                    label={`${name} reps to`}
                                    inputMode="numeric"
                                    value={s.reps_max}
                                    bad={badRange(s) || unreadable(s.reps_max, parseWhole)}
                                    onChange={(reps_max) => setSet(e.key, s.key, { reps_max })}
                                  />
                                </span>
                              }
                            />
                            <SetCell header="RPE">
                              <CellSelect
                                label={`${name} target RPE`}
                                value={s.rpe}
                                options={RPE_VALUES}
                                onChange={(rpe) => setSet(e.key, s.key, { rpe })}
                              />
                            </SetCell>
                          </tr>
                        );
                      })}
                    </SetTable>
                    <FieldRow
                      label="Rest"
                      suffix="min:s"
                      placeholder="None"
                      value={e.rest.text ?? (e.rest.stored == null ? '' : fmtClock(e.rest.stored))}
                      aria-invalid={unreadable(e.rest.text, parseClock) || undefined}
                      onChange={(v) => {
                        const text = v.target.value;
                        setExercise(e.key, (y) => ({ ...y, rest: { ...y.rest, text } }));
                      }}
                      onBlur={() => {
                        const { text } = e.rest;
                        if (text === null || clockText(text) === text) return;
                        setExercise(e.key, (y) => ({ ...y, rest: { ...y.rest, text: clockText(text) } }));
                      }}
                    />
                    {e.alternates.map((b) => (
                      <ListRow
                        key={b}
                        title={titleOf(b)}
                        detail="Backup"
                        trailing={
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Remove backup ${titleOf(b)}`}
                            onClick={() => {
                              setExercise(e.key, (y) => ({
                                ...y,
                                alternates: y.alternates.filter((a) => a !== b),
                              }));
                              focusNext(`[data-exercise="${e.key}"] .exercise-title button`);
                            }}
                          >
                            <Icon name="close" />
                          </button>
                        }
                      />
                    ))}
                    {e.alternates.length < 20 && (
                      <ListRow title="Add Backup" action onPress={() => setPicking({ backupFor: e.key })} />
                    )}
                    {moduleOn(units, 'progression') && (
                      <ProgressionRows
                        value={e.progression}
                        onChange={(progression) => setExercise(e.key, (y) => ({ ...y, progression }))}
                        fallback={() => progressionDraft(defaultProgression(units, type))}
                      />
                    )}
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
                  {tried && firstBad === e.key && <ErrorText error={UNREADABLE} />}
                </section>
              );
            })}
            <Section>
              <ListRow title="Add Exercise" action onPress={() => setPicking({})} />
            </Section>
            {id && (
              <Section>
                <ListRow title="Delete Routine" destructive onPress={() => void onDelete()} />
              </Section>
            )}
          </div>
        </div>
      </Editor>
      {picking && (
        <Sheet
          title={picking.backupFor ? 'Add a Backup' : picking.replace ? 'Replace Exercise' : 'Add Exercise'}
          onClose={() => setPicking(null)}
        >
          <ExercisePicker onPick={pick} />
        </Sheet>
      )}
    </>
  );
}

function ProgressionRows({
  value,
  onChange,
  fallback,
}: {
  value: DraftProgression | null;
  onChange: (p: DraftProgression | null) => void;
  fallback: () => DraftProgression;
}) {
  const bad = value && badProgression(value);
  return (
    <>
      <PickerRow
        title="Progression"
        value={value?.rule ?? ''}
        options={[
          { value: '', label: 'Off' },
          ...PROGRESSION_RULES.map((r) => ({ value: r, label: RULE_NAMES[r] })),
        ]}
        onChange={(rule) => onChange(rule === '' ? null : { ...(value ?? fallback()), rule })}
      />
      {value && bad && (
        <>
          <FieldRow
            label="Increase By"
            suffix={value.unit}
            inputMode="decimal"
            value={value.increment}
            aria-invalid={bad.increment || undefined}
            onChange={(e) => onChange({ ...value, increment: e.target.value })}
          />
          <PickerRow
            title="Unit"
            value={value.unit}
            options={INCREMENT_UNITS.map((u) => ({ value: u, label: u }))}
            onChange={(unit) => onChange({ ...value, unit })}
          />
          <FieldRow
            label="Deload After"
            suffix={value.stalls.trim() === '1' ? 'miss' : 'misses'}
            inputMode="numeric"
            value={value.stalls}
            aria-invalid={bad.stalls || undefined}
            onChange={(e) => onChange({ ...value, stalls: e.target.value })}
          />
          <FieldRow
            label="Deload By"
            suffix="%"
            inputMode="decimal"
            value={value.deload}
            aria-invalid={bad.deload || undefined}
            onChange={(e) => onChange({ ...value, deload: e.target.value })}
          />
        </>
      )}
    </>
  );
}
