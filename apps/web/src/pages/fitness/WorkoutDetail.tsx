import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { api, ApiError, type Schemas, unwrap } from '../../api/client';
import { Icon } from '../../components/ui';
import { ButtonLink, ErrorText, ListRow, Loading, Menu, Page, Section, useConfirm } from '../../ui';
import {
  type FitExercise,
  fmtDate,
  fmtDuration,
  fmtTime,
  fmtVolume,
  RECORD_LABELS,
  recordValue,
  setNames,
  setText,
  supersetNumbers,
  useExerciseMap,
  useUnits,
} from './common';
import { setPlates, useGymFor } from './Gyms';
import './history.css';

type Workout = Schemas['FitWorkout'];
type Exercise = Workout['exercises'][number];
type Pr = Workout['prs'][number];

export const workoutQuery = (id: string) => ({
  queryKey: ['fitness', 'workout', id],
  queryFn: () => unwrap(api.GET('/fitness/v1/workouts/{id}', { params: { path: { id } } })),
});

const BACK = { to: '/fitness/workouts', label: 'History' } as const;

/** A logged workout, read-only: a page of its own, or `beside` the list, which then has the page's title. */
export function WorkoutDetail({
  id,
  beside,
  deleting,
  error,
  onDelete,
}: {
  id: string;
  beside?: boolean;
  /** Being deleted, or just deleted: asking for it again would show that it's missing. */
  deleting?: boolean;
  /** Why deleting it failed. */
  error?: Error | null;
  onDelete: () => void;
}) {
  const confirm = useConfirm();
  const workout = useQuery({ ...workoutQuery(id), enabled: !deleting });
  const missing = workout.error instanceof ApiError && workout.error.status === 404;
  const w = missing ? undefined : workout.data;
  const failed = <ErrorText error={error ?? workout.error} />;

  if (!w) {
    const waiting = workout.error ? failed : <Loading label="Loading the workout" />;
    return beside ? (
      waiting
    ) : (
      <Page title="Workout" back={BACK}>
        {waiting}
      </Page>
    );
  }

  const ask = async () => {
    const yes = await confirm({
      title: `Delete “${w.title}”?`,
      message: 'This can’t be undone.',
      action: 'Delete Workout',
      destructive: true,
    });
    if (yes) onDelete();
  };
  const actions = (
    <>
      <ButtonLink to="/fitness/workouts/$id/edit" params={{ id }}>
        Edit
      </ButtonLink>
      <Menu
        label="Workout options"
        items={[
          { label: 'Delete Workout', destructive: true, disabled: deleting, onPress: () => void ask() },
        ]}
      >
        <Icon name="more" />
      </Menu>
    </>
  );
  const date = (
    <p className="workout-date">
      {fmtDate(w.local_date)}, {w.local_date.slice(0, 4)} · {fmtTime(w.started_at)}
      {w.ended_at && ` – ${fmtTime(w.ended_at)}`}
    </p>
  );
  if (beside) {
    return (
      <div className="workout-body">
        <div className="pane-head">
          <div>
            <h2>{w.title}</h2>
            {date}
          </div>
          <div className="page-actions">{actions}</div>
        </div>
        {failed}
        <Body workout={w} />
      </div>
    );
  }
  return (
    <Page title={w.title} back={BACK} actions={actions}>
      {date}
      {failed}
      <Body workout={w} />
    </Page>
  );
}

function Body({ workout: w }: { workout: Workout }) {
  const units = useUnits();
  // The gym it was done at: a past workout never borrows the active one.
  const gym = useGymFor(w.gym_id, { isNew: false });
  const library = useExerciseMap(
    w.exercises.flatMap((e) => (e.substituted_for ? [e.exercise_id, e.substituted_for] : [e.exercise_id])),
  );
  const supersets = supersetNumbers(w.exercises);
  const sets = w.exercises.flatMap((e) => e.sets);
  const warmups = sets.filter((s) => s.type === 'warmup').length;

  // Records by set. One for the whole session (no set) goes on the exercise's first entry, so an
  // exercise logged twice says it once.
  const bySet = new Map<string, Pr[]>();
  const bySession = new Map<string, Pr[]>();
  for (const p of w.prs) {
    const [map, key] = p.set_id ? [bySet, p.set_id] : [bySession, p.exercise_id];
    map.set(key, [...(map.get(key) ?? []), p]);
  }
  const first = new Map<string, string>();
  for (const e of w.exercises) if (!first.has(e.exercise_id)) first.set(e.exercise_id, e.id);
  const titleOf = (p: Pr) =>
    (
      w.exercises.find((e) => e.sets.some((s) => s.id === p.set_id)) ??
      w.exercises.find((e) => e.exercise_id === p.exercise_id)
    )?.exercise_title ?? p.exercise_id;

  return (
    <>
      <Section>
        <ListRow title="Duration" value={w.ended_at ? fmtDuration(w.duration_s) : 'In progress'} />
        <ListRow title="Volume" value={fmtVolume(w.volume_kg, units.unit_weight)} />
        <ListRow
          title="Sets"
          detail={warmups > 0 && `And ${warmups} warm-up${warmups === 1 ? '' : 's'}`}
          value={sets.length - warmups}
        />
      </Section>
      {w.prs.length > 0 && (
        <Section header="Records">
          {w.prs.map((p, i) => (
            <ListRow
              key={`${p.set_id ?? p.exercise_id}-${p.kind}-${i}`}
              testId="workout-pr"
              title={titleOf(p)}
              detail={RECORD_LABELS[p.kind]}
              value={recordValue(p.kind, p.value, units)}
            />
          ))}
        </Section>
      )}
      {w.notes && (
        <Section header="Notes">
          <p className="workout-note">{w.notes}</p>
        </Section>
      )}
      {w.exercises.map((e) => (
        <ExerciseCard
          key={e.id}
          exercise={e}
          superset={e.superset_group === null ? undefined : supersets.get(e.superset_group)}
          insteadOf={e.substituted_for ? library.get(e.substituted_for)?.title : undefined}
          sessionPrs={first.get(e.exercise_id) === e.id ? bySession.get(e.exercise_id) : undefined}
          recordsOf={(setId) => bySet.get(setId)}
          platesOf={(kg) => setPlates(gym, library.get(e.exercise_id), kg)}
        />
      ))}
    </>
  );
}

const kinds = (prs: Pr[]) => prs.map((p) => RECORD_LABELS[p.kind]).join(' · ');

function ExerciseCard({
  exercise: e,
  superset,
  insteadOf,
  sessionPrs,
  recordsOf,
  platesOf,
}: {
  exercise: Exercise;
  superset?: number;
  insteadOf?: FitExercise['title'];
  sessionPrs?: Pr[];
  recordsOf: (setId: string) => Pr[] | undefined;
  platesOf: (kg: number | null) => string | null;
}) {
  const names = setNames(e.sets);
  return (
    <section className="list" data-testid="workout-exercise">
      <div className="workout-exercise">
        <h2>
          <Link to="/fitness/exercises/$id" params={{ id: e.exercise_id }}>
            {e.exercise_title}
          </Link>
        </h2>
        {superset !== undefined && <p>Superset {superset}</p>}
        {insteadOf && <p>Instead of {insteadOf}</p>}
        {sessionPrs && <p data-testid="session-pr">{kinds(sessionPrs)}</p>}
        {e.notes && <p>{e.notes}</p>}
        {e.sets.length === 0 ? (
          <p>No sets.</p>
        ) : (
          <ol className="set-lines">
            {e.sets.map((s, i) => (
              <SetLine
                key={s.id}
                set={s}
                name={names[i]!}
                records={recordsOf(s.id)}
                plates={platesOf(s.weight_kg ?? s.target_weight_kg)}
              />
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function SetLine({
  set: s,
  name,
  records,
  plates,
}: {
  set: Exercise['sets'][number];
  name: { tag: string; name: string };
  records?: Pr[];
  plates: ReactNode;
}) {
  const units = useUnits();
  return (
    <li data-testid="set-row">
      <span className="tag" aria-hidden="true">
        {name.tag}
      </span>
      <span className="values">
        <span className="visually-hidden">{name.name}: </span>
        {setText(s, units)}
        <span className="secondary">
          {s.rpe !== null && ` · RPE ${s.rpe}`}
          {s.rir !== null && ` · ${s.rir} RIR`}
          {plates && <span data-testid="set-plates"> · {plates}</span>}
        </span>
        {records && <span className="records">{kinds(records)}</span>}
      </span>
    </li>
  );
}
