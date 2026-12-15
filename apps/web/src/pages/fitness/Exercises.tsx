import {
  addDays,
  CHART_METRICS,
  EQUIPMENT,
  EXERCISE_TYPES,
  MUSCLE_GROUPS,
  type ChartMetric,
} from '@macrotracker/shared/fitness';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { LineChart } from '../../components/charts';
import { Icon, OrbLoader, Section, Sheet, SmallOrb } from '../../components/ui';
import { today } from '../../format';
import {
  type FitExercise,
  fmtDate,
  fmtDateYear,
  fmtVolume,
  fmtWeight,
  FitnessNav,
  label,
  RECORD_LABELS,
  recordValue,
  SET_TYPE_TAGS,
  setText,
  useInvalidateFitness,
  useUnits,
} from './common';
import { ExerciseMediaView, ExerciseThumb } from './ExerciseMedia';
import { type ExerciseFilter, ExerciseFilters, useExercises } from './ExercisePicker';

export function ExercisesPage() {
  const [filter, setFilter] = useState<ExerciseFilter>({ q: '', muscle: '', equipment: '' });
  const [creating, setCreating] = useState(false);
  const list = useExercises(filter, 200);
  return (
    <>
      <h1>Exercises</h1>
      <FitnessNav />
      <ExerciseFilters filter={filter} onChange={setFilter} />
      <div className="row wrap plain-row">
        <div className="segmented" role="group" aria-label="Which exercises">
          {(
            [
              ['All', undefined, false],
              ['Custom', true, false],
              ['Archived', undefined, true],
            ] as const
          ).map(([name, custom, archived]) => (
            <button
              key={name}
              type="button"
              aria-pressed={filter.custom === custom && !!filter.archived === archived}
              onClick={() => setFilter({ ...filter, custom, archived })}
            >
              {name}
            </button>
          ))}
        </div>
        <span className="grow" />
        <button className="button tonal" type="button" onClick={() => setCreating(true)}>
          <Icon name="add" /> Custom exercise
        </button>
      </div>
      <div className="card">
        {list.isPending && <OrbLoader message="Loading the library…" />}
        {list.exercises
          .filter((e) => !filter.archived || e.archived)
          .map((e) => (
            <Link
              key={e.id}
              className="row"
              to="/fitness/exercises/$id"
              params={{ id: e.id }}
              data-testid="exercise-row"
            >
              <ExerciseThumb media={e.media} />
              <span className="grow">
                <div className="name">{e.title}</div>
                <div className="secondary small">
                  {label(e.primary_muscle)} · {label(e.equipment)}
                  {e.is_custom ? ' · custom' : ''}
                  {e.archived ? ' · archived' : ''}
                </div>
              </span>
              <span aria-hidden="true">›</span>
            </Link>
          ))}
        {list.isSuccess && list.exercises.length === 0 && (
          <div className="row secondary">No exercises found.</div>
        )}
      </div>
      {creating && <ExerciseSheet onClose={() => setCreating(false)} />}
    </>
  );
}

/** Create a custom exercise, or edit one (title, type, equipment, muscles). */
function ExerciseSheet({ exercise, onClose }: { exercise?: FitExercise; onClose: () => void }) {
  const invalidate = useInvalidateFitness();
  const [title, setTitle] = useState(exercise?.title ?? '');
  const [type, setType] = useState<FitExercise['type']>(exercise?.type ?? 'weight_reps');
  const [equipment, setEquipment] = useState<FitExercise['equipment']>(exercise?.equipment ?? 'barbell');
  const [muscle, setMuscle] = useState<FitExercise['primary_muscle']>(exercise?.primary_muscle ?? 'chest');
  const [secondary, setSecondary] = useState<FitExercise['secondary_muscles']>(
    exercise?.secondary_muscles ?? [],
  );
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: title.trim(),
        type,
        equipment,
        primary_muscle: muscle,
        secondary_muscles: secondary.filter((m) => m !== muscle),
      };
      return exercise
        ? unwrap(api.PATCH('/fitness/v1/exercises/{id}', { params: { path: { id: exercise.id } }, body }))
        : unwrap(api.POST('/fitness/v1/exercises', { body: { ...body, id: newId() } }));
    },
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
  });
  return (
    <Sheet title={exercise ? 'Edit exercise' : 'New custom exercise'} onClose={onClose}>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (title.trim()) save.mutate();
        }}
      >
        <label className="field">
          <span>Name</span>
          <input className="input" required value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span>Measured by</span>
          <select className="input" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            {EXERCISE_TYPES.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Equipment</span>
          <select
            className="input"
            value={equipment}
            onChange={(e) => setEquipment(e.target.value as typeof equipment)}
          >
            {EQUIPMENT.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Primary muscle</span>
          <select
            className="input"
            value={muscle}
            onChange={(e) => setMuscle(e.target.value as typeof muscle)}
          >
            {MUSCLE_GROUPS.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="field chips">
          <legend>Secondary muscles</legend>
          {MUSCLE_GROUPS.filter((m) => m !== muscle).map((m) => (
            <label key={m} className="chip">
              <input
                type="checkbox"
                checked={secondary.includes(m)}
                onChange={(e) =>
                  setSecondary(e.target.checked ? [...secondary, m] : secondary.filter((x) => x !== m))
                }
              />
              {label(m)}
            </label>
          ))}
        </fieldset>
        {save.isError && <p className="error">{save.error.message}</p>}
        <p>
          <button className="button wide" type="submit" disabled={!title.trim() || save.isPending}>
            {exercise ? 'Save' : 'Create exercise'}
          </button>
        </p>
      </form>
    </Sheet>
  );
}

const CHART_RANGES = [
  { key: '3m', label: '3 months', days: 91 },
  { key: '1y', label: 'Year', days: 365 },
  { key: 'all', label: 'All time', days: null },
] as const;

export function ExerciseDetailPage() {
  const { id } = useParams({ from: '/fitness/exercises/$id' });
  const units = useUnits();
  const invalidate = useInvalidateFitness();
  const [editing, setEditing] = useState(false);
  const exercise = useQuery({
    queryKey: ['fitness', 'exercise', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/exercises/{id}', { params: { path: { id } } })),
  });
  const records = useQuery({
    queryKey: ['fitness', 'records', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/exercises/{id}/records', { params: { path: { id } } })),
  });
  const strength = useQuery({
    queryKey: ['fitness', 'strength', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/exercises/{id}/strength-level', { params: { path: { id } } })),
  });
  const archive = useMutation({
    mutationFn: (archived: boolean) =>
      archived
        ? unwrap(api.DELETE('/fitness/v1/exercises/{id}', { params: { path: { id } } }))
        : unwrap(
            api.PATCH('/fitness/v1/exercises/{id}', { params: { path: { id } }, body: { archived: false } }),
          ),
    onSuccess: invalidate,
  });

  if (exercise.isPending) return <OrbLoader message="Loading the exercise…" />;
  if (exercise.isError) return <p className="error">{exercise.error.message}</p>;
  const e = exercise.data;
  const r = records.data;
  return (
    <>
      <p>
        <Link className="button plain" to="/fitness/exercises">
          ‹ Exercises
        </Link>
      </p>
      <h1>{e.title}</h1>
      <p className="secondary">
        {label(e.primary_muscle)}
        {e.secondary_muscles.length > 0 && ` (+ ${e.secondary_muscles.map(label).join(', ')})`} ·{' '}
        {label(e.equipment)} · {label(e.type)}
        {e.is_custom ? ' · custom' : ''}
        {e.archived ? ' · archived' : ''}
      </p>
      <ExerciseMediaView media={e.media} title={e.title} />
      <PinnedNote exercise={e} />

      <Section header="Records">
        {records.isPending ? (
          <OrbLoader />
        ) : !r || Object.keys(r.records).length === 0 ? (
          <div className="row secondary">No sessions yet.</div>
        ) : (
          Object.entries(r.records).map(([kind, h]) =>
            h ? (
              <Link
                key={kind}
                className="row"
                to="/fitness/workouts/$id"
                params={{ id: h.workout_id }}
                data-testid="record"
              >
                <span className="grow">
                  <div className="name">{RECORD_LABELS[kind as keyof typeof RECORD_LABELS]}</div>
                  <div className="secondary small">{fmtDateYear(h.local_date)}</div>
                </span>
                <strong className="numeric">{recordValue(kind, h.value, units)}</strong>
              </Link>
            ) : null,
          )
        )}
      </Section>
      {r && r.sessions > 0 && <p className="footer">{r.sessions} sessions in all.</p>}

      <ExerciseChart id={id} />

      {r && r.set_records.length > 0 && (
        <Section header="Set records" footer="The heaviest weight for each rep count.">
          {r.set_records.map((s) => (
            <Link key={s.reps} className="row" to="/fitness/workouts/$id" params={{ id: s.workout_id }}>
              <span className="grow">
                {s.reps} rep{s.reps === 1 ? '' : 's'}
              </span>
              <span className="secondary small">{fmtDate(s.local_date)}</span>
              <strong className="numeric">{fmtWeight(s.weight_kg, units.unit_weight)}</strong>
            </Link>
          ))}
        </Section>
      )}

      {strength.data?.lift && <StrengthLevel s={strength.data} />}

      <ExerciseHistory id={id} />

      {e.instructions.length > 0 && (
        <Section header="How to">
          <ol className="instructions">
            {e.instructions.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </Section>
      )}

      <p className="actions">
        {e.is_custom && (
          <button className="button tonal" type="button" onClick={() => setEditing(true)}>
            Edit exercise
          </button>
        )}
        <button
          className="button danger"
          type="button"
          disabled={archive.isPending}
          onClick={() => archive.mutate(!e.archived)}
        >
          {e.archived ? 'Restore to the library' : 'Archive'}
        </button>
      </p>
      <p className="footer">Archiving hides an exercise from the library; its history and records stay.</p>
      {archive.isError && <p className="error">{archive.error.message}</p>}
      {editing && <ExerciseSheet exercise={e} onClose={() => setEditing(false)} />}
    </>
  );
}

function PinnedNote({ exercise }: { exercise: FitExercise }) {
  const invalidate = useInvalidateFitness();
  const [text, setText] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PATCH('/fitness/v1/exercises/{id}', {
          params: { path: { id: exercise.id } },
          body: { pinned_note: text?.trim() || null },
        }),
      ),
    onSuccess: async () => {
      setText(null);
      await invalidate();
    },
  });
  return (
    <Section header="Pinned note" footer="Shown on this exercise every session, e.g. “seat at 4”.">
      {text === null ? (
        <button className="row" type="button" onClick={() => setText(exercise.pinned_note ?? '')}>
          <span className={`grow${exercise.pinned_note ? '' : ' secondary'}`} data-testid="pinned-note">
            {exercise.pinned_note ?? 'Add a note'}
          </span>
          <span className="secondary small">Edit</span>
        </button>
      ) : (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <input
            className="input"
            aria-label="Pinned note"
            maxLength={500}
            value={text}
            autoFocus
            onChange={(e) => setText(e.target.value)}
          />
          <button className="button" type="submit" disabled={save.isPending}>
            Save
          </button>
        </form>
      )}
    </Section>
  );
}

function ExerciseChart({ id }: { id: string }) {
  const units = useUnits();
  const [metric, setMetric] = useState<ChartMetric>('e1rm');
  const [range, setRange] = useState<(typeof CHART_RANGES)[number]['key']>('1y');
  const r = CHART_RANGES.find((x) => x.key === range)!;
  const date = today();
  const from = r.days ? addDays(date, -r.days) : undefined;
  const chart = useQuery({
    queryKey: ['fitness', 'chart', id, metric, from],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/exercises/{id}/chart', {
          params: { path: { id }, query: { metric, ...(from ? { from, to: date } : {}) } },
        }),
      ),
  });
  return (
    <Section header="Chart">
      <div className="row wrap">
        <select
          className="input compact"
          aria-label="Chart metric"
          value={metric}
          onChange={(e) => setMetric(e.target.value as ChartMetric)}
        >
          {CHART_METRICS.map((m) => (
            <option key={m} value={m}>
              {RECORD_LABELS[m]}
            </option>
          ))}
        </select>
        <select
          className="input compact"
          aria-label="Chart range"
          value={range}
          onChange={(e) => setRange(e.target.value as typeof range)}
        >
          {CHART_RANGES.map((x) => (
            <option key={x.key} value={x.key}>
              {x.label}
            </option>
          ))}
        </select>
      </div>
      {chart.isPending ? (
        <OrbLoader />
      ) : (
        <LineChart
          name={RECORD_LABELS[metric]}
          points={(chart.data?.points ?? []).map((p) => ({
            key: p.workout_id,
            label: fmtDate(p.local_date).slice(5),
            value: p.value,
          }))}
          format={(v) => recordValue(metric, v, units)}
        />
      )}
    </Section>
  );
}

function StrengthLevel({ s }: { s: Schemas['FitStrengthLevel'] }) {
  const units = useUnits();
  return (
    <Section
      header="Strength level"
      footer="Against open strength standards for your sex, age and body weight (not other users)."
    >
      {s.level ? (
        <div className="row">
          <span className="grow">
            <div className="name">{label(s.level)} standard</div>
            <div className="secondary small">
              Best 1RM {s.best ? fmtWeight(s.best.e1rm_kg, units.unit_weight) : '–'}
              {s.ratio != null && ` · ${s.ratio.toFixed(2)}× body weight`}
            </div>
          </span>
          {s.next && (
            <span className="secondary small">
              {label(s.next.level)} at {fmtWeight(s.next.kg, units.unit_weight)}
            </span>
          )}
        </div>
      ) : (
        <div className="row secondary">
          {s.best
            ? 'Add your sex, birth date and a weigh-in in the MacroTracker app to see your level.'
            : 'Log this lift to see your level.'}
        </div>
      )}
      {s.thresholds.map((t) => (
        <div className="row" key={t.level}>
          <span className={`grow${s.level === t.level ? '' : ' secondary'}`}>{label(t.level)}</span>
          <span className="numeric">{fmtWeight(t.kg, units.unit_weight)}</span>
        </div>
      ))}
    </Section>
  );
}

function ExerciseHistory({ id }: { id: string }) {
  const units = useUnits();
  const history = useInfiniteQuery({
    queryKey: ['fitness', 'history', id],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/fitness/v1/exercises/{id}/history', {
          params: { path: { id }, query: { limit: 10, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const sessions = history.data?.pages.flatMap((p) => p.sessions) ?? [];
  return (
    <>
      <h2 className="section-header">History</h2>
      {history.isPending && <SmallOrb label="Loading history" />}
      {sessions.length === 0 && history.isSuccess && <p className="secondary">No sessions yet.</p>}
      {sessions.map((s) => {
        let n = 0;
        return (
          <div className="card" key={s.workout_id} data-testid="history-session">
            <Link className="row" to="/fitness/workouts/$id" params={{ id: s.workout_id }}>
              <span className="grow">
                <div className="name">{s.title}</div>
                <div className="secondary small">
                  {fmtDateYear(s.local_date)} · {fmtVolume(s.volume_kg, units.unit_weight)}
                  {s.best_e1rm_kg != null && ` · 1RM ${fmtWeight(s.best_e1rm_kg, units.unit_weight)}`}
                </div>
              </span>
              {s.prs.length > 0 && <span className="badge pr">{s.prs.length} PR</span>}
            </Link>
            {s.sets.map((x) => {
              if (x.type !== 'warmup') n++;
              return (
                <div className="row compact-row" key={x.id}>
                  <span className="set-tag">{SET_TYPE_TAGS[x.type] ?? n}</span>
                  <span className="grow numeric">{setText(x, units)}</span>
                  {x.rpe != null && <span className="secondary small">RPE {x.rpe}</span>}
                </div>
              );
            })}
          </div>
        );
      })}
      {history.hasNextPage && (
        <p>
          <button className="button tonal wide" type="button" onClick={() => void history.fetchNextPage()}>
            Older sessions
          </button>
        </p>
      )}
    </>
  );
}
