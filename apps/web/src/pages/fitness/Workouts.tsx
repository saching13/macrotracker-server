import { weekStartOf } from '@macrotracker/shared/fitness';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { Icon, OrbLoader, Section } from '../../components/ui';
import { setPlates, useGymFor } from './Gyms';
import {
  fmtDate,
  fmtDateYear,
  fmtDuration,
  fmtTime,
  fmtVolume,
  FitnessNav,
  RECORD_LABELS,
  recordValue,
  SET_TYPE_TAGS,
  setText,
  useExerciseMap,
  useInvalidateFitness,
  useUnits,
  useWeekStart,
} from './common';

type Card = Schemas['FitWorkoutCard'];

export function WorkoutsPage() {
  const units = useUnits();
  const weekStart = useWeekStart();
  const feed = useInfiniteQuery({
    queryKey: ['fitness', 'workouts'],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/fitness/v1/workouts', {
          params: { query: { limit: 30, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const cards = feed.data?.pages.flatMap((p) => p.workouts) ?? [];
  const weeks: { start: string; cards: Card[] }[] = [];
  for (const c of cards) {
    const start = weekStartOf(c.local_date, weekStart);
    if (weeks.at(-1)?.start !== start) weeks.push({ start, cards: [] });
    weeks.at(-1)!.cards.push(c);
  }

  return (
    <>
      <h1>Workouts</h1>
      <FitnessNav />
      <p>
        <Link className="button wide" to="/fitness/workouts/new">
          <Icon name="add" /> Add past workout
        </Link>
      </p>
      {feed.isPending ? (
        <OrbLoader message="Loading workouts…" />
      ) : feed.isError ? (
        <p className="error">{feed.error.message}</p>
      ) : cards.length === 0 ? (
        <p className="secondary">
          No workouts yet. Log one from your phone, add a past one, or import your history.
        </p>
      ) : (
        weeks.map((w) => {
          const volume = w.cards.reduce((a, c) => a + c.volume_kg, 0);
          const prs = w.cards.reduce((a, c) => a + c.pr_count, 0);
          return (
            <section key={w.start} data-testid="week">
              <h2 className="section-header">
                Week of {fmtDate(w.start).slice(5)} · {w.cards.length} workout
                {w.cards.length === 1 ? '' : 's'} · {fmtVolume(volume, units.unit_weight)}
                {prs > 0 && ` · ${prs} PR${prs === 1 ? '' : 's'}`}
              </h2>
              <div className="card">
                {w.cards.map((c) => (
                  <Link
                    key={c.id}
                    className="row"
                    to="/fitness/workouts/$id"
                    params={{ id: c.id }}
                    data-testid="workout-card"
                  >
                    <span className="grow">
                      <div className="name">{c.title}</div>
                      <div className="secondary small">
                        {fmtDate(c.local_date)} · {fmtTime(c.started_at)} · {fmtDuration(c.duration_s)} ·{' '}
                        {c.exercise_count} exercises · {c.set_count} sets
                      </div>
                    </span>
                    <span className="numeric small">{fmtVolume(c.volume_kg, units.unit_weight)}</span>
                    {c.pr_count > 0 && (
                      <span className="badge pr" aria-label={`${c.pr_count} records`}>
                        {c.pr_count} PR
                      </span>
                    )}
                  </Link>
                ))}
              </div>
            </section>
          );
        })
      )}
      {feed.hasNextPage && (
        <p>
          <button
            className="button tonal wide"
            type="button"
            disabled={feed.isFetchingNextPage}
            onClick={() => void feed.fetchNextPage()}
          >
            {feed.isFetchingNextPage ? 'Loading…' : 'Older workouts'}
          </button>
        </p>
      )}
    </>
  );
}

export function WorkoutDetailPage() {
  const { id } = useParams({ from: '/fitness/workouts/$id' });
  const units = useUnits();
  const navigate = useNavigate();
  const invalidate = useInvalidateFitness();
  const [confirming, setConfirming] = useState(false);
  const workout = useQuery({
    queryKey: ['fitness', 'workout', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/workouts/{id}', { params: { path: { id } } })),
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/fitness/v1/workouts/{id}', { params: { path: { id } } })),
    onSuccess: async () => {
      await invalidate();
      await navigate({ to: '/fitness/workouts' });
    },
  });
  // Plate lines: the gym it was done at (a past workout never borrows the active one), and each
  // exercise's equipment.
  const gym = useGymFor(workout.data?.gym_id ?? null, { isNew: false });
  const library = useExerciseMap(workout.data?.exercises.map((e) => e.exercise_id) ?? []);

  if (workout.isPending) return <OrbLoader message="Loading the workout…" />;
  if (workout.isError) return <p className="error">{workout.error.message}</p>;
  const w = workout.data;
  // Records by set id; a session record (no set) goes on the first entry of its exercise, so an
  // exercise logged twice gets one badge.
  const firstEntry = new Map<string, string>();
  for (const e of w.exercises) if (!firstEntry.has(e.exercise_id)) firstEntry.set(e.exercise_id, e.id);
  const sessionKey = (workoutExerciseId: string) => `session:${workoutExerciseId}`;
  const setPrs = new Map<string, Schemas['FitWorkoutPr'][]>();
  for (const p of w.prs) {
    const key = p.set_id ?? sessionKey(firstEntry.get(p.exercise_id) ?? p.exercise_id);
    setPrs.set(key, [...(setPrs.get(key) ?? []), p]);
  }
  const prTitle = (p: Schemas['FitWorkoutPr']) => {
    const owner = p.set_id
      ? w.exercises.find((e) => e.sets.some((s) => s.id === p.set_id))
      : w.exercises.find((e) => e.exercise_id === p.exercise_id);
    return owner?.exercise_title ?? p.exercise_id;
  };
  return (
    <>
      <p>
        <Link className="button plain" to="/fitness/workouts">
          ‹ Workouts
        </Link>
      </p>
      <h1>{w.title}</h1>
      <p className="secondary">
        {fmtDateYear(w.local_date)} · {fmtTime(w.started_at)} · {fmtDuration(w.duration_s)} ·{' '}
        {fmtVolume(w.volume_kg, units.unit_weight)}
      </p>
      {w.notes && <p>{w.notes}</p>}
      {w.prs.length > 0 && (
        <Section header={`${w.prs.length} record${w.prs.length === 1 ? '' : 's'}`}>
          {w.prs.map((p, i) => (
            <div className="row" key={`${p.set_id ?? p.exercise_id}-${p.kind}-${i}`} data-testid="workout-pr">
              <span className="badge pr">PR</span>
              <span className="grow">
                <div className="name">{prTitle(p)}</div>
                <div className="secondary small">{RECORD_LABELS[p.kind]}</div>
              </span>
              <strong className="numeric">{recordValue(p.kind, p.value, units)}</strong>
            </div>
          ))}
        </Section>
      )}
      {w.exercises.map((e) => {
        let working = 0;
        const sessionPr = setPrs.get(sessionKey(e.id));
        return (
          <section key={e.id} data-testid="workout-exercise">
            <h2 className="section-header">
              {e.superset_group != null && <span className="badge">Superset {e.superset_group + 1}</span>}{' '}
              <Link to="/fitness/exercises/$id" params={{ id: e.exercise_id }}>
                {e.exercise_title}
              </Link>
              {sessionPr && (
                <>
                  {' '}
                  <span className="badge pr" data-testid="session-pr">
                    Session volume PR
                  </span>
                </>
              )}
            </h2>
            <div className="card">
              {e.notes && <div className="row secondary small">{e.notes}</div>}
              {e.sets.map((s) => {
                if (s.type !== 'warmup') working++;
                const prs = setPrs.get(s.id);
                const plates = setPlates(gym, library.get(e.exercise_id), s.weight_kg ?? s.target_weight_kg);
                return (
                  <div className="row" key={s.id} data-testid="set-row">
                    <span className="set-tag">{SET_TYPE_TAGS[s.type] ?? working}</span>
                    <span className="grow numeric">
                      {setText(s, units)}
                      {s.rpe != null && <span className="secondary small"> · RPE {s.rpe}</span>}
                      {s.rir != null && <span className="secondary small"> · {s.rir} RIR</span>}
                      {plates && (
                        <span className="secondary small" data-testid="set-plates">
                          {' '}
                          · {plates}
                        </span>
                      )}
                    </span>
                    {prs?.map((p) => (
                      <span key={p.kind} className="badge pr" title={RECORD_LABELS[p.kind]}>
                        {RECORD_LABELS[p.kind]}
                      </span>
                    ))}
                  </div>
                );
              })}
              {e.sets.length === 0 && <div className="row secondary">No sets.</div>}
            </div>
          </section>
        );
      })}
      <p className="actions">
        <Link className="button" to="/fitness/workouts/$id/edit" params={{ id }}>
          Edit
        </Link>
        {confirming ? (
          <button
            className="button danger"
            type="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Delete for good
          </button>
        ) : (
          <button className="button danger" type="button" onClick={() => setConfirming(true)}>
            Delete
          </button>
        )}
      </p>
      {remove.isError && <p className="error">{remove.error.message}</p>}
    </>
  );
}
