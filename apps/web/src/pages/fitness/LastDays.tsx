import { useQuery } from '@tanstack/react-query';
import { api, type Schemas, unwrap } from '../../api/client';
import { Icon } from '../../ui/Icon';
import { today } from '../../format';
import { ErrorText, ListRow, Section } from '../../ui';
import { fmtDate } from './common';
import './progress.css';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Totals up to today: this week, the last 7 days and all time. */
export function useOverview() {
  const now = today();
  return useQuery({
    queryKey: ['fitness', 'overview', now],
    queryFn: () => unwrap(api.GET('/fitness/v1/stats/overview', { params: { query: { today: now } } })),
  });
}

export function LastDays() {
  const overview = useOverview();
  return (
    <>
      <ErrorText error={overview.error} />
      {overview.data && <LastDaysSection overview={overview.data} />}
    </>
  );
}

/** A circle for each of the last 7 days, checked when trained; `streak` adds the weeks in a row. */
export function LastDaysSection({
  overview,
  streak,
}: {
  overview: Schemas['FitStatsOverview'];
  streak?: boolean;
}) {
  return (
    <Section header="Last 7 Days">
      <ul className="last-days" role="list">
        {overview.last_7_days.days.map((d) => (
          <li key={d.date}>
            <span className="letter" aria-hidden="true">
              {fmtDate(d.date)[0]}
            </span>
            <span
              className={`day${d.workouts > 0 ? ' trained' : ''}${d.is_today ? ' today' : ''}`}
              aria-hidden="true"
            >
              {d.workouts > 0 && <Icon name="check" />}
            </span>
            <span className="visually-hidden">
              {d.is_today ? 'Today' : fmtDate(d.date)}:{' '}
              {d.workouts > 0 ? plural(d.workouts, 'workout') : 'no workout'}
            </span>
          </li>
        ))}
      </ul>
      {streak && <ListRow title="Streak" value={plural(overview.streak_weeks, 'week')} />}
    </Section>
  );
}
