import {
  type ExerciseType,
  INCREMENT_UNITS,
  PROGRESSION_RULES,
  RPE_VALUES,
  SET_TYPES,
  type SetType,
} from '@macrotracker/shared/fitness';
import { displayToKg, massLabel } from '@macrotracker/shared/units';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { Icon, OrbLoader, Sheet } from '../../components/ui';
import {
  type FitExercise,
  type FitSettings,
  fmtClock,
  label,
  moduleOn,
  SET_TYPE_LABELS,
  setFields,
  useExerciseMap,
  useInvalidateFitness,
  useUnits,
  weightInput,
} from './common';
import { ExercisePicker } from './ExercisePicker';
import { parseClock } from './WorkoutEditor';

type Progression = NonNullable<Schemas['FitRoutineExercise']['progression']>;

interface DraftSet {
  key: string;
  id?: string;
  type: SetType;
  reps_min: string;
  reps_max: string;
  weight: string;
  duration: string;
  rpe: string;
}
interface DraftExercise {
  key: string;
  id?: string;
  exercise_id: string;
  alternates: string[];
  superset_group: number | null;
  rest: string;
  notes: string;
  progression: Progression | null;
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
  weight: '',
  duration: '',
  rpe: '',
});

const int = (s: string) => {
  const n = Number(s.trim());
  return s.trim() === '' || !Number.isInteger(n) ? null : n;
};
const dec = (s: string) => {
  const n = Number(s.trim().replace(',', '.'));
  return s.trim() === '' || !Number.isFinite(n) ? null : n;
};

function toDraft(r: Schemas['FitRoutine'], units: FitSettings): Draft {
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
        rest: e.rest_seconds == null ? '' : String(e.rest_seconds),
        notes: e.notes ?? '',
        progression: e.progression,
        sets: e.sets
          .slice()
          .sort((a, b) => a.position - b.position)
          .map((s) => ({
            key: s.id,
            id: s.id,
            type: s.type,
            reps_min: s.reps_min == null ? '' : String(s.reps_min),
            reps_max: s.reps_max == null ? '' : String(s.reps_max),
            weight: weightInput(s.weight_kg, units.unit_weight),
            duration: s.duration_s == null ? '' : fmtClock(s.duration_s),
            rpe: s.rpe_target == null ? '' : String(s.rpe_target),
          })),
      })),
  };
}

export function NewRoutinePage() {
  return <RoutineEditor initial={{ title: '', folder_id: null, notes: '', exercises: [] }} />;
}

export function EditRoutinePage() {
  const { id } = useParams({ from: '/fitness/routines/$id' });
  const units = useUnits();
  const routine = useQuery({
    queryKey: ['fitness', 'routine', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/routines/{id}', { params: { path: { id } } })),
  });
  if (routine.isPending) return <OrbLoader message="Loading the routine…" />;
  if (routine.isError) return <p className="error">{routine.error.message}</p>;
  return <RoutineEditor id={id} initial={toDraft(routine.data, units)} position={routine.data.position} />;
}

function defaultProgression(units: FitSettings, type: ExerciseType | undefined): Progression {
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
  const navigate = useNavigate();
  const invalidate = useInvalidateFitness();
  const [draft, setDraft] = useState(initial);
  const [routineId] = useState(() => id ?? newId());
  const [picking, setPicking] = useState<{ alternateFor?: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const library = useExerciseMap(draft.exercises.flatMap((e) => [e.exercise_id, ...e.alternates]));
  const folders = useQuery({
    queryKey: ['fitness', 'routine-folders'],
    queryFn: () => unwrap(api.GET('/fitness/v1/routine-folders')),
  });

  const setExercise = (key: string, f: (e: DraftExercise) => DraftExercise) =>
    setDraft((d) => ({ ...d, exercises: d.exercises.map((e) => (e.key === key ? f(e) : e)) }));
  const setSet = (ex: string, key: string, patch: Partial<DraftSet>) =>
    setExercise(ex, (e) => ({ ...e, sets: e.sets.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));

  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: draft.title.trim(),
        folder_id: draft.folder_id,
        notes: draft.notes.trim() || null,
        ...(position !== undefined ? { position } : {}),
        exercises: draft.exercises.map((e) => {
          const f = setFields(library.get(e.exercise_id)?.type ?? 'weight_reps');
          return {
            ...(e.id ? { id: e.id } : {}),
            exercise_id: e.exercise_id,
            alternates: e.alternates,
            superset_group: e.superset_group,
            rest_seconds: int(e.rest),
            notes: e.notes.trim() || null,
            progression: e.progression,
            sets: e.sets.map((s) => {
              const w = dec(s.weight);
              return {
                ...(s.id ? { id: s.id } : {}),
                type: s.type,
                reps_min: f.reps ? int(s.reps_min) : null,
                reps_max: f.reps ? int(s.reps_max) : null,
                weight_kg: f.weight && w != null ? displayToKg(w, units.unit_weight) : null,
                duration_s: f.duration ? parseClock(s.duration) : null,
                rpe_target: dec(s.rpe),
              };
            }),
          };
        }),
      };
      return id
        ? unwrap(api.PUT('/fitness/v1/routines/{id}', { params: { path: { id } }, body }))
        : unwrap(api.POST('/fitness/v1/routines', { body: { ...body, id: routineId } }));
    },
    onSuccess: async () => {
      await invalidate();
      await navigate({ to: '/fitness/routines' });
    },
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/fitness/v1/routines/{id}', { params: { path: { id: id! } } })),
    onSuccess: async () => {
      await invalidate();
      await navigate({ to: '/fitness/routines' });
    },
  });

  const pick = (x: FitExercise) => {
    if (picking?.alternateFor) {
      setExercise(picking.alternateFor, (e) =>
        e.alternates.includes(x.id) || e.exercise_id === x.id
          ? e
          : { ...e, alternates: [...e.alternates, x.id] },
      );
    } else {
      setDraft((d) => ({
        ...d,
        exercises: [
          ...d.exercises,
          {
            key: newId(),
            exercise_id: x.id,
            alternates: [],
            superset_group: null,
            rest: units.default_rest_seconds != null ? String(units.default_rest_seconds) : '',
            notes: '',
            progression: null,
            sets: [newSet(), newSet(), newSet()],
          },
        ],
      }));
    }
    setPicking(null);
  };

  const showProgression = moduleOn(units, 'progression');

  return (
    <>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (draft.title.trim()) save.mutate();
        }}
      >
        <p>
          <Link className="button plain" to="/fitness/routines">
            ‹ Routines
          </Link>
        </p>
        <h1>{id ? 'Edit routine' : 'New routine'}</h1>
        <div className="card form-card">
          <label className="field">
            <span>Routine name</span>
            <input
              className="input"
              required
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Folder</span>
            <select
              className="input"
              value={draft.folder_id ?? ''}
              onChange={(e) => setDraft({ ...draft, folder_id: e.target.value || null })}
            >
              <option value="">No folder</option>
              {folders.data?.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
          </label>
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
          const x = library.get(e.exercise_id);
          const f = setFields(x?.type ?? 'weight_reps');
          const linked =
            i > 0 && e.superset_group != null && e.superset_group === draft.exercises[i - 1]!.superset_group;
          return (
            <section key={e.key} data-testid="routine-exercise">
              <div className="exercise-head">
                <h2 className="section-header grow">
                  {e.superset_group != null && <span className="badge">Superset {e.superset_group + 1}</span>}{' '}
                  {x?.title ?? '…'}
                </h2>
                {i > 0 && (
                  <button
                    className="button plain small-button"
                    type="button"
                    aria-pressed={linked}
                    onClick={() =>
                      setDraft((d) => {
                        const xs = [...d.exercises];
                        const prev = xs[i - 1]!;
                        if (linked) xs[i] = { ...e, superset_group: null };
                        else {
                          const g =
                            prev.superset_group ?? Math.max(-1, ...xs.map((y) => y.superset_group ?? -1)) + 1;
                          xs[i - 1] = { ...prev, superset_group: g };
                          xs[i] = { ...e, superset_group: g };
                        }
                        return { ...d, exercises: xs };
                      })
                    }
                  >
                    {linked ? 'Unlink' : 'Superset'}
                  </button>
                )}
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`Remove ${x?.title ?? 'exercise'}`}
                  onClick={() =>
                    setDraft((d) => ({ ...d, exercises: d.exercises.filter((y) => y.key !== e.key) }))
                  }
                >
                  <Icon name="close" />
                </button>
              </div>
              <div className="card">
                <div className="set-grid" role="table" aria-label={`${x?.title ?? 'Exercise'} sets`}>
                  <div className="set-grid-row head secondary small" role="row">
                    <span role="columnheader">Set</span>
                    {f.reps && <span role="columnheader">Reps</span>}
                    {f.weight && <span role="columnheader">{massLabel(units.unit_weight)}</span>}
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
                        onChange={(v) => setSet(e.key, s.key, { type: v.target.value as SetType })}
                      >
                        {SET_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t === 'normal' ? String(n + 1) : SET_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                      {f.reps && (
                        <span className="rep-range">
                          <input
                            className="input compact"
                            inputMode="numeric"
                            aria-label={`Set ${n + 1} reps from`}
                            value={s.reps_min}
                            onChange={(v) => setSet(e.key, s.key, { reps_min: v.target.value })}
                          />
                          –
                          <input
                            className="input compact"
                            inputMode="numeric"
                            aria-label={`Set ${n + 1} reps to`}
                            value={s.reps_max}
                            onChange={(v) => setSet(e.key, s.key, { reps_max: v.target.value })}
                          />
                        </span>
                      )}
                      {f.weight && (
                        <input
                          className="input compact"
                          inputMode="decimal"
                          aria-label={`Set ${n + 1} weight`}
                          value={s.weight}
                          onChange={(v) => setSet(e.key, s.key, { weight: v.target.value })}
                        />
                      )}
                      {f.duration && (
                        <input
                          className="input compact"
                          placeholder="m:ss"
                          aria-label={`Set ${n + 1} time`}
                          value={s.duration}
                          onChange={(v) => setSet(e.key, s.key, { duration: v.target.value })}
                        />
                      )}
                      <select
                        className="input compact"
                        aria-label={`Set ${n + 1} target RPE`}
                        value={s.rpe}
                        onChange={(v) => setSet(e.key, s.key, { rpe: v.target.value })}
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
                          setExercise(e.key, (y) => ({ ...y, sets: y.sets.filter((z) => z.key !== s.key) }))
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
                    setExercise(e.key, (y) => {
                      const last = y.sets.at(-1);
                      return {
                        ...y,
                        sets: [...y.sets, last ? { ...last, key: newId(), id: undefined } : newSet()],
                      };
                    })
                  }
                >
                  <span className="grow">+ Add set</span>
                </button>
                <label className="row">
                  <span className="grow">Rest (seconds)</span>
                  <input
                    className="input compact"
                    inputMode="numeric"
                    aria-label={`${x?.title ?? 'Exercise'} rest seconds`}
                    value={e.rest}
                    onChange={(v) => setExercise(e.key, (y) => ({ ...y, rest: v.target.value }))}
                  />
                </label>
                <div className="row wrap">
                  <span className="grow">
                    Backups{' '}
                    <span className="secondary small">
                      {e.alternates.length
                        ? e.alternates.map((a) => library.get(a)?.title ?? '…').join(', ')
                        : 'none'}
                    </span>
                  </span>
                  {e.alternates.length > 0 && (
                    <button
                      className="button plain small-button"
                      type="button"
                      onClick={() => setExercise(e.key, (y) => ({ ...y, alternates: [] }))}
                    >
                      Clear
                    </button>
                  )}
                  <button
                    className="button plain small-button"
                    type="button"
                    onClick={() => setPicking({ alternateFor: e.key })}
                  >
                    Add backup
                  </button>
                </div>
                {showProgression && (
                  <ProgressionRow
                    value={e.progression}
                    onChange={(p) => setExercise(e.key, (y) => ({ ...y, progression: p }))}
                    fallback={() => defaultProgression(units, x?.type)}
                    name={x?.title ?? 'Exercise'}
                  />
                )}
              </div>
            </section>
          );
        })}

        <p>
          <button className="button tonal wide" type="button" onClick={() => setPicking({})}>
            <Icon name="add" /> Add exercise
          </button>
        </p>
        {save.isError && <p className="error">{save.error.message}</p>}
        <p className="actions">
          <button className="button" type="submit" disabled={!draft.title.trim() || save.isPending}>
            {save.isPending ? 'Saving…' : 'Save routine'}
          </button>
          {id &&
            (confirmDelete ? (
              <button className="button danger" type="button" onClick={() => remove.mutate()}>
                Delete for good
              </button>
            ) : (
              <button className="button danger" type="button" onClick={() => setConfirmDelete(true)}>
                Delete routine
              </button>
            ))}
        </p>
      </form>
      {picking && (
        <Sheet
          title={picking.alternateFor ? 'Add a backup exercise' : 'Add exercise'}
          onClose={() => setPicking(null)}
        >
          <ExercisePicker onPick={pick} />
        </Sheet>
      )}
    </>
  );
}

function ProgressionRow({
  value,
  onChange,
  fallback,
  name,
}: {
  value: Progression | null;
  onChange: (p: Progression | null) => void;
  fallback: () => Progression;
  name: string;
}) {
  return (
    <div className="row wrap">
      <span className="grow">Progression</span>
      <select
        className="input compact"
        aria-label={`${name} progression rule`}
        value={value?.rule ?? ''}
        onChange={(e) =>
          onChange(
            e.target.value ? { ...(value ?? fallback()), rule: e.target.value as Progression['rule'] } : null,
          )
        }
      >
        <option value="">None</option>
        {PROGRESSION_RULES.map((r) => (
          <option key={r} value={r}>
            {label(r)}
          </option>
        ))}
      </select>
      {value && (
        <>
          <span className="inline-field">
            +
            <input
              className="input compact"
              inputMode="decimal"
              aria-label={`${name} increment`}
              value={value.increment}
              onChange={(e) => {
                const n = dec(e.target.value);
                if (n != null && n > 0) onChange({ ...value, increment: n });
              }}
            />
            <select
              className="input compact"
              aria-label={`${name} increment unit`}
              value={value.increment_unit}
              onChange={(e) =>
                onChange({ ...value, increment_unit: e.target.value as Progression['increment_unit'] })
              }
            >
              {INCREMENT_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </span>
          <span className="inline-field secondary small">
            deload −
            <input
              className="input compact"
              inputMode="numeric"
              aria-label={`${name} deload percent`}
              value={value.deload_percent}
              onChange={(e) => {
                const n = dec(e.target.value);
                if (n != null && n >= 0 && n <= 50) onChange({ ...value, deload_percent: n });
              }}
            />
            % after
            <input
              className="input compact"
              inputMode="numeric"
              aria-label={`${name} stalls before a deload`}
              value={value.stall_limit}
              onChange={(e) => {
                const n = int(e.target.value);
                if (n != null && n >= 1 && n <= 20) onChange({ ...value, stall_limit: n });
              }}
            />
            stalls
          </span>
        </>
      )}
    </div>
  );
}
