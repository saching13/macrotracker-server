import { weekStartOf } from '@macrotracker/shared/fitness';
import { type InfiniteData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { Icon } from '../../components/ui';
import { today } from '../../format';
import { AppButton, ButtonLink, ErrorText, ListRow, Loading, Page, Section } from '../../ui';
import { fmtDuration, fmtVolume, useInvalidateFitness, useUnits, useWeekStart } from './common';
import { dayLabel, weekLabel } from './historyDates';
import { WorkoutDetail } from './WorkoutDetail';
import './history.css';

type Card = Schemas['FitWorkoutCard'];
type Feed = Schemas['FitWorkoutFeed'];

const FEED_KEY = ['fitness', 'workouts'];
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Room for the list and a workout side by side. Asked here too, so a pane that isn't shown isn't fetched. */
const WIDE = '(min-width: 1200px)';
const watchWide = (changed: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};
const useWide = () => useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches);

function useDeleteWorkout() {
  const qc = useQueryClient();
  const invalidate = useInvalidateFitness();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/fitness/v1/workouts/{id}', { params: { path: { id } } })),
    onSuccess: (_, id) => {
      // Out of the list at once; the refetch brings the rest up to date.
      qc.setQueryData<InfiniteData<Feed>>(
        FEED_KEY,
        (feed) =>
          feed && {
            ...feed,
            pages: feed.pages.map((p) => ({ ...p, workouts: p.workouts.filter((w) => w.id !== id) })),
          },
      );
      void invalidate();
    },
  });
}

/** The list at /fitness/workouts and a workout at /fitness/workouts/$id: side by side when there's room. */
export function HistoryPage() {
  const { id } = useParams({ strict: false });
  const wide = useWide();
  const navigate = useNavigate();
  const feed = useInfiniteQuery({
    queryKey: FEED_KEY,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/fitness/v1/workouts', {
          params: { query: { limit: 30, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: wide || !id,
  });
  const cards = feed.data?.pages.flatMap((p) => p.workouts);
  const shown = id ?? (wide ? cards?.[0]?.id : undefined);

  const { mutate, reset, variables, isPending, isSuccess, error } = useDeleteWorkout();
  const deleted = isSuccess ? variables : undefined;
  // What's open now, for a delete that finishes after something else was opened.
  const current = useRef(id);
  useEffect(() => {
    current.current = id;
  }, [id]);
  useEffect(() => {
    if (!deleted || deleted === shown) return;
    // The deleted workout is off the page, and its menu button, which had the focus, with it.
    if (!document.activeElement || document.activeElement === document.body) {
      document.querySelector<HTMLElement>('main h1')?.focus();
    }
    reset();
  }, [deleted, shown, reset]);

  const detail = shown && (
    <WorkoutDetail
      key={shown}
      id={shown}
      beside={wide}
      deleting={variables === shown && (isPending || isSuccess)}
      error={variables === shown ? error : null}
      onDelete={() =>
        mutate(shown, {
          onSuccess: () => {
            if (current.current === shown) void navigate({ to: '/fitness/workouts', replace: true });
          },
        })
      }
    />
  );
  if (!wide && detail) return detail;

  const olderFailed = feed.isFetchNextPageError;
  const list = (
    <div className="history-list">
      {!olderFailed && <ErrorText error={feed.error} />}
      {!cards && !feed.error && <Loading label="Loading workouts" />}
      {cards && <Weeks cards={cards} more={feed.hasNextPage} shown={shown} />}
      {olderFailed && <ErrorText error={feed.error} />}
      {feed.hasNextPage && (
        <AppButton wide disabled={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
          {feed.isFetchingNextPage ? 'Loading…' : 'Older Workouts'}
        </AppButton>
      )}
    </div>
  );
  return (
    <Page
      title="History"
      actions={
        <>
          <Link className="icon-button" to="/fitness/calendar" aria-label="Calendar">
            <Icon name="calendar" />
          </Link>
          <ButtonLink kind="filled" to="/fitness/workouts/new">
            <Icon name="add" />
            Log a Workout
          </ButtonLink>
        </>
      }
    >
      {wide ? (
        <div className="history-split">
          {list}
          {detail && (
            // A new pane for each workout, so it starts at the top.
            <section
              className="history-pane"
              aria-label="Workout"
              key={shown}
              data-scroll-restoration-id={`workout-${shown}`}
            >
              {detail}
            </section>
          )}
        </div>
      ) : (
        list
      )}
    </Page>
  );
}

function Weeks({ cards, more, shown }: { cards: Card[]; more: boolean; shown?: string }) {
  const units = useUnits();
  const weekStart = useWeekStart();
  const date = today();
  const weeks: { start: string; cards: Card[] }[] = [];
  for (const c of cards) {
    const start = weekStartOf(c.local_date, weekStart);
    if (weeks.at(-1)?.start !== start) weeks.push({ start, cards: [] });
    weeks.at(-1)!.cards.push(c);
  }
  if (weeks.length === 0 && !more) {
    return (
      <Section footer="Log one from your phone, add a past one here, or import your history.">
        <ListRow title="No workouts yet." />
        <ListRow title="Import Workouts" to="/fitness/import" />
      </Section>
    );
  }
  return weeks.map((w, i) => {
    const volume = w.cards.reduce((a, c) => a + c.volume_kg, 0);
    const records = w.cards.reduce((a, c) => a + c.pr_count, 0);
    // The rest of the last week may be on the next page, so its totals would be wrong.
    const cut = more && i === weeks.length - 1;
    return (
      <div key={w.start} data-testid="week">
        <Section
          header={weekLabel(w.start, date, weekStart)}
          footer={
            !cut &&
            [
              count(w.cards.length, 'workout'),
              fmtVolume(volume, units.unit_weight),
              ...(records > 0 ? [count(records, 'record')] : []),
            ].join(' · ')
          }
        >
          {w.cards.map((c) => (
            <WorkoutRow key={c.id} card={c} date={date} unit={units.unit_weight} current={c.id === shown} />
          ))}
        </Section>
      </div>
    );
  });
}

function WorkoutRow({
  card: c,
  date,
  unit,
  current,
}: {
  card: Card;
  date: string;
  unit: string;
  current: boolean;
}) {
  return (
    // The list keeps its place while the workout beside it changes; a workout on its own page starts at the top.
    <Link
      className="list-row"
      to="/fitness/workouts/$id"
      params={{ id: c.id }}
      resetScroll={!window.matchMedia(WIDE).matches}
      aria-current={current ? 'page' : undefined}
      data-testid="workout-card"
    >
      <span className="row-text">
        <span>{c.title}</span>
        <span className="row-detail">
          {dayLabel(c.local_date, date)} · {c.ended_at ? fmtDuration(c.duration_s) : 'In progress'} ·{' '}
          {fmtVolume(c.volume_kg, unit)}
        </span>
        <span className="row-detail">
          {count(c.exercise_count, 'exercise')} · {count(c.set_count, 'set')}
        </span>
      </span>
      {c.pr_count > 0 && <span className="row-value">{count(c.pr_count, 'record')}</span>}
    </Link>
  );
}
