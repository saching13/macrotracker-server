import { addDays } from '@macrotracker/shared/fitness';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { api, unwrap } from '../../api/client';
import { BarChart, ShareBar } from '../../components/charts';
import { OrbLoader, Section } from '../../components/ui';
import { today } from '../../format';
import {
  fmtDate,
  fmtDuration,
  fmtShortMonth,
  fmtVolume,
  FitnessNav,
  label,
  moduleOn,
  RECORD_LABELS,
  recordValue,
  useUnits,
} from './common';

export function FitnessHomePage() {
  const date = today();
  const units = useUnits();
  const overview = useQuery({
    queryKey: ['fitness', 'overview', date],
    queryFn: () => unwrap(api.GET('/fitness/v1/stats/overview', { params: { query: { today: date } } })),
  });
  const next = useQuery({
    queryKey: ['fitness', 'next', date],
    queryFn: () => unwrap(api.GET('/fitness/v1/schedule/next', { params: { query: { today: date } } })),
  });
  const week = useQuery({
    queryKey: ['fitness', 'summary', date, 1],
    queryFn: () => unwrap(api.GET('/fitness/v1/summary', { params: { query: { today: date, weeks: 1 } } })),
  });
  const recent = useQuery({
    queryKey: ['fitness', 'summary', date, 4],
    queryFn: () => unwrap(api.GET('/fitness/v1/summary', { params: { query: { today: date, weeks: 4 } } })),
  });

  return (
    <>
      <h1>Fitness</h1>
      <FitnessNav />
      {overview.isPending ? (
        <OrbLoader message="Loading your training…" />
      ) : overview.isError ? (
        <p className="error">{overview.error.message}</p>
      ) : (
        <>
          <div className="stat-grid" data-testid="profile-header">
            <div className="card stat">
              <div className="value numeric">{overview.data.total_workouts}</div>
              <div className="secondary small">Workouts</div>
            </div>
            <div className="card stat">
              <div className="value numeric">{fmtDuration(overview.data.this_week.duration_s)}</div>
              <div className="secondary small">This week</div>
            </div>
            <div className="card stat">
              <div className="value numeric">{overview.data.streak_weeks}</div>
              <div className="secondary small">Week streak</div>
            </div>
          </div>
          <Section header="Last 7 days">
            <div className="week" aria-label="Last 7 days">
              {overview.data.last_7_days.days.map((d) => (
                <div key={d.date} className={d.is_today ? 'today' : undefined}>
                  <div className="secondary small">{fmtDate(d.date).slice(0, 2)}</div>
                  <div aria-label={`${fmtDate(d.date)}: ${d.workouts ? `${d.workouts} workout` : 'rest'}`}>
                    <span className={`day-dot${d.workouts ? ' on' : ''}`} />
                  </div>
                </div>
              ))}
            </div>
          </Section>
        </>
      )}

      <Section header="Next session">
        {next.isPending ? (
          <OrbLoader />
        ) : next.data?.next ? (
          <div className="row">
            <span className="grow">
              <div className="name" data-testid="next-session">
                {next.data.next.routine_title}
              </div>
              <div className="secondary small">
                {next.data.next.date === date ? 'Today' : fmtDate(next.data.next.date)}
                {next.data.next.moved_from && ` · moved from ${fmtDate(next.data.next.moved_from)}`}
              </div>
            </span>
            <Link
              className="button tonal"
              to="/fitness/workouts/new"
              search={{
                routine: next.data.next.routine_id,
                date: next.data.next.date,
                slot: next.data.next.slot,
              }}
            >
              Log it
            </Link>
          </div>
        ) : (
          <Link className="row" to="/fitness/routines">
            <span className="grow secondary">No session planned. Set up a schedule in Routines.</span>
            <span aria-hidden="true">›</span>
          </Link>
        )}
      </Section>
      <p className="footer">Live sessions run in the phone app; here you log workouts after the fact.</p>

      <ProfileChart />

      <Section header="This week by muscle">
        {week.data && week.data.muscles.length > 0 ? (
          week.data.muscles
            .filter((m) => m.sets > 0)
            .map((m) => (
              <div className="row" key={m.muscle}>
                <span className="muscle-name">{label(m.muscle)}</span>
                <span className="grow">
                  <ShareBar value={m.share.sets} color="var(--protein)" />
                </span>
                <span className="numeric secondary small">
                  {Math.round(m.sets * 10) / 10} sets · {fmtVolume(m.volume_kg, units.unit_weight)}
                </span>
              </div>
            ))
        ) : (
          <div className="row secondary">Nothing trained yet this week.</div>
        )}
      </Section>

      <Section header="Recent records">
        {recent.data && recent.data.prs.length > 0 ? (
          recent.data.prs
            .slice(-8)
            .reverse()
            .map((p) => (
              <Link
                key={`${p.workout_id}-${p.exercise_id}-${p.kind}`}
                className="row"
                to="/fitness/workouts/$id"
                params={{ id: p.workout_id }}
                data-testid="recent-pr"
              >
                <span className="badge pr">PR</span>
                <span className="grow">
                  <div className="name">{p.title}</div>
                  <div className="secondary small">
                    {RECORD_LABELS[p.kind]} · {fmtDate(p.local_date)}
                  </div>
                </span>
                <strong className="numeric">{recordValue(p.kind, p.value, units)}</strong>
              </Link>
            ))
        ) : (
          <div className="row secondary">No records in the last 4 weeks.</div>
        )}
      </Section>

      <div className="tiles">
        <Link className="card tile" to="/fitness/progress">
          Statistics
        </Link>
        <Link className="card tile" to="/fitness/exercises">
          Exercises
        </Link>
        {moduleOn(units, 'body') && (
          <Link className="card tile" to="/fitness/measures">
            Measures
          </Link>
        )}
        <Link className="card tile" to="/fitness/progress" hash="calendar">
          Calendar
        </Link>
      </div>
    </>
  );
}

const METRICS = [
  { key: 'duration', label: 'Duration' },
  { key: 'volume', label: 'Volume' },
  { key: 'reps', label: 'Reps' },
] as const;
const RANGES = [
  { key: '3m', label: '3 months', days: 7 * 13, bucket: 'week' },
  { key: '1y', label: 'Year', days: 365, bucket: 'month' },
  { key: 'all', label: 'All time', days: null, bucket: 'year' },
] as const;

/** Hevy's profile chart: duration, volume or reps per week, month or year. */
export function ProfileChart() {
  const units = useUnits();
  const date = today();
  const [metric, setMetric] = useState<(typeof METRICS)[number]['key']>('duration');
  const [range, setRange] = useState<(typeof RANGES)[number]['key']>('3m');
  const r = RANGES.find((x) => x.key === range)!;
  const from = r.days ? addDays(date, -r.days + 1) : undefined;
  const trend = useQuery({
    queryKey: ['fitness', 'trend', metric, r.bucket, from, date],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/stats/trend', {
          params: { query: { metric, bucket: r.bucket, to: date, ...(from ? { from } : {}) } },
        }),
      ),
  });
  const format = (v: number) =>
    metric === 'duration'
      ? fmtDuration(v)
      : metric === 'volume'
        ? fmtVolume(v, units.unit_weight)
        : String(v);
  const name = METRICS.find((m) => m.key === metric)!.label;
  const points = (trend.data?.points ?? []).map((p) => ({
    key: p.start,
    label:
      r.bucket === 'week'
        ? fmtDate(p.start).slice(5)
        : r.bucket === 'month'
          ? fmtShortMonth(p.start)
          : p.start.slice(0, 4),
    value: p.value,
  }));
  const total = points.reduce((a, p) => a + p.value, 0);
  return (
    <Section header="Training">
      <div className="row wrap">
        <div className="segmented" role="group" aria-label="Chart metric">
          {METRICS.map((m) => (
            <button
              key={m.key}
              type="button"
              aria-pressed={metric === m.key}
              onClick={() => setMetric(m.key)}
            >
              {m.label}
            </button>
          ))}
        </div>
        <select
          className="input compact"
          aria-label="Range"
          value={range}
          onChange={(e) => setRange(e.target.value as typeof range)}
        >
          {RANGES.map((x) => (
            <option key={x.key} value={x.key}>
              {x.label}
            </option>
          ))}
        </select>
      </div>
      {trend.isPending ? (
        <OrbLoader />
      ) : (
        <BarChart
          points={points}
          format={format}
          summary={`${name} per ${r.bucket}: ${format(total)} in all over ${points.length} ${r.bucket}s.`}
        />
      )}
    </Section>
  );
}
