import { addDays, isStatDate, MIN_STAT_DATE } from '@macrotracker/shared/fitness';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { Icon } from '../../ui/Icon';
import { today } from '../../format';
import {
  AppButton,
  Columns,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  Page,
  Section,
  Segmented,
} from '../../ui';
import { BarChart, HBar } from '../../ui/charts';
import {
  fmtCount,
  fmtDuration,
  fmtMonth,
  fmtShortMonth,
  fmtVolume,
  label,
  RECORD_LABELS,
  recordValue,
  useUnits,
} from './common';
import { dayLabel, shiftMonth } from './historyDates';
import './reports.css';

type Period = 'month' | 'year';
const PERIODS = [
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
] as const;

const count = (n: number, one: string) => `${fmtCount(n)} ${n === 1 ? one : `${one}s`}`;
const percent = (share: number) => `${Math.round(share * 100)}%`;
/** "4.5 sets": a secondary muscle counts for part of a set. */
const setsText = (n: number) => {
  const sets = Math.round(n * 10) / 10;
  return `${sets} ${sets === 1 ? 'set' : 'sets'}`;
};
/** "November 2026" or "2026", for any day in it. */
const periodName = (p: Period, date: string) => (p === 'year' ? date.slice(0, 4) : fmtMonth(date));
const startOf = (p: Period, date: string) =>
  p === 'year' ? `${date.slice(0, 4)}-01-01` : `${date.slice(0, 7)}-01`;
/** The last day of a year, or today in this one, so its Month opens on the latest month. */
const yearDay = (year: string, now: string) => (`${year}-12-31` > now ? now : `${year}-12-31`);

const trendQuery = (bucket: Period, to: string) => ({
  queryKey: ['fitness', 'reports', bucket, to],
  queryFn: () =>
    unwrap(api.GET('/fitness/v1/stats/trend', { params: { query: { metric: 'workouts', bucket, to } } })),
});

export function ReportsPage() {
  const now = today();
  const months = useQuery(trendQuery('month', now));
  const years = useQuery(trendQuery('year', now));
  /** The periods with a workout, newest first. */
  const trained = (points: Schemas['FitBucketPoint'][]) => points.filter((p) => p.value > 0).reverse();
  const recent = months.data && trained(months.data.points).slice(0, 12);
  return (
    <Page title="Reports" back={{ to: '/fitness/progress', label: 'Progress' }}>
      <ErrorText error={months.error ?? years.error} />
      <Columns>
        <div>
          {!recent && !months.error && <Loading label="Loading the months" />}
          {recent?.length === 0 && (
            <Section>
              <ListRow
                title="No workouts yet."
                detail="A month and its year show here once you’ve logged a workout in them."
              />
            </Section>
          )}
          {recent && recent.length > 0 && (
            <Section header="Months">
              {recent.map((p) => (
                <ListRow
                  key={p.start}
                  title={fmtMonth(p.start)}
                  value={count(p.value, 'workout')}
                  to="/fitness/reports/$period/$date"
                  params={{ period: 'month', date: p.start }}
                />
              ))}
            </Section>
          )}
        </div>
        <div>
          {years.data && trained(years.data.points).length > 0 && (
            <Section header="Years">
              {trained(years.data.points).map((p) => {
                const year = p.start.slice(0, 4);
                return (
                  <ListRow
                    key={year}
                    title={year}
                    detail={year === now.slice(0, 4) ? 'So far' : undefined}
                    value={count(p.value, 'workout')}
                    to="/fitness/reports/$period/$date"
                    params={{ period: 'year', date: yearDay(year, now) }}
                  />
                );
              })}
            </Section>
          )}
          <AnyMonth now={now} />
        </div>
      </Columns>
    </Page>
  );
}

function AnyMonth({ now }: { now: string }) {
  const navigate = useNavigate();
  const [month, setMonth] = useState(shiftMonth(now.slice(0, 7), -1));
  const [error, setError] = useState<string | null>(null);
  const open = (e: FormEvent) => {
    e.preventDefault();
    const date = `${month.trim()}-01`;
    // Some browsers have no month picker, and it's a text field there.
    if (!isDay(date)) setError('Enter a month as YYYY-MM.');
    else if (date > now) setError('That month hasn’t started yet.');
    else void navigate({ to: '/fitness/reports/$period/$date', params: { period: 'month', date } });
  };
  return (
    <form className="page-body report-list" noValidate onSubmit={open}>
      <Section header="Any Month">
        <FieldRow
          label="Month"
          type="month"
          placeholder="YYYY-MM"
          max={now.slice(0, 7)}
          value={month}
          aria-invalid={!!error || undefined}
          onChange={(e) => {
            setError(null);
            setMonth(e.target.value);
          }}
        />
      </Section>
      <ErrorText error={error} />
      <AppButton type="submit" wide>
        Open Report
      </AppButton>
    </form>
  );
}

/** A day that exists, in the years the statistics take: an address can say anything. */
const isDay = (date: string) => isStatDate(date) && addDays(date, 0) === date;

export function ReportPage() {
  const { period, date } = useParams({ from: '/fitness/reports/$period/$date' });
  const now = today();
  const known = (period === 'month' || period === 'year') && isDay(date);
  if (known && startOf(period, date) <= now) return <Report period={period} date={date} now={now} />;
  return (
    <Page title="Report" back={{ to: '/fitness/reports', label: 'Reports' }}>
      <Section>
        {known ? (
          <ListRow title={`That ${period} hasn’t started yet.`} />
        ) : (
          <ListRow
            title="There’s no report at this address."
            detail="It ends in month or year, then a day in it, like month/2026-01-01."
          />
        )}
        <ListRow title="All Reports" to="/fitness/reports" />
      </Section>
    </Page>
  );
}

function Report({ period, date, now }: { period: Period; date: string; now: string }) {
  const navigate = useNavigate();
  const start = startOf(period, date);
  const report = useQuery({
    queryKey: ['fitness', 'report', period, start],
    queryFn: () =>
      unwrap(api.GET('/fitness/v1/stats/report', { params: { query: { period, date: start } } })),
  });
  // Back leaves the reports looked through, rather than going through them again.
  const show = (p: Period, d: string) =>
    void navigate({
      to: '/fitness/reports/$period/$date',
      params: { period: p, date: d > now ? now : d },
      replace: true,
      resetScroll: false,
    });
  const beside = (by: -1 | 1) =>
    period === 'month'
      ? `${shiftMonth(date.slice(0, 7), by)}-01`
      : `${String(Number(date.slice(0, 4)) + by).padStart(4, '0')}-12-31`;
  const step = (by: -1 | 1) => {
    const to = beside(by);
    const none = startOf(period, to) > now || to < MIN_STAT_DATE;
    return (
      // Not `disabled`, which would drop the focus of whoever just pressed it.
      <button
        type="button"
        className="icon-button"
        aria-label={`${by === 1 ? 'Next' : 'Previous'} ${label(period)}`}
        aria-disabled={none}
        onClick={() => !none && show(period, to)}
      >
        <Icon name={by === 1 ? 'forward' : 'back'} />
      </button>
    );
  };
  const name = periodName(period, date);
  return (
    <Page title={name} back={{ to: '/fitness/reports', label: 'Reports' }}>
      <div className="report-bar">
        <Segmented label="Period" value={period} options={PERIODS} onChange={(p) => show(p, date)} />
        <div className="report-steps">
          {step(-1)}
          {step(1)}
        </div>
        <span className="visually-hidden" role="status">
          {name}
        </span>
      </div>
      <ErrorText error={report.error} />
      {!report.data && !report.error && <Loading label="Putting the report together" />}
      {report.data && <ReportBody report={report.data} period={period} now={now} />}
    </Page>
  );
}

function ReportBody({
  report: r,
  period,
  now,
}: {
  report: Schemas['FitStatsReport'];
  period: Period;
  now: string;
}) {
  const units = useUnits();
  const volume = (kg: number) => fmtVolume(kg, units.unit_weight);
  const before = periodName(period, r.previous.from);
  const totals = (
    [
      ['Workouts', 'workouts', fmtCount],
      ['Duration', 'duration_s', fmtDuration],
      ['Volume', 'volume_kg', volume],
      ['Sets', 'sets', fmtCount],
    ] as const
  ).map(([title, key, text]) => {
    const [value, past] = [r.totals[key], r.previous.totals[key]];
    const change = past > 0 ? Math.round(((value - past) / past) * 100) : null;
    return {
      title,
      value: text(value),
      detail: `${before}: ${text(past)}${change === null ? '' : ` (${change >= 0 ? '+' : '−'}${Math.abs(change)}%)`}`,
    };
  });

  const muscles = new Map(
    r.muscles.previous.map((m) => [m.muscle, { sets: 0, share: 0, previous: m.share.sets }]),
  );
  for (const m of r.muscles.current) {
    muscles.set(m.muscle, {
      sets: m.sets,
      share: m.share.sets,
      previous: muscles.get(m.muscle)?.previous ?? 0,
    });
  }
  const shares = [...muscles]
    .filter(([, m]) => m.share > 0 || m.previous > 0)
    .sort(([, a], [, b]) => b.share - a.share || b.previous - a.previous);
  const longest = Math.max(...shares.map(([, m]) => Math.max(m.share, m.previous)));
  const compare = shares.some(([, m]) => m.previous > 0);

  const row = (title: string, value: string, detail?: string) => (
    <ListRow key={title} testId="report-total" title={title} detail={detail} value={value} />
  );
  return (
    <Columns>
      <div>
        <Section>
          {totals.map((t) => row(t.title, t.value, t.detail))}
          {row('Training Days', count(r.workout_days.length, 'day'))}
          {row('Longest Streak', count(r.longest_streak_weeks, 'week'))}
          {r.busiest_month && row('Busiest Month', fmtMonth(r.busiest_month))}
        </Section>

        {r.months.length > 0 && (
          <Section header="Volume by Month">
            <BarChart
              points={r.months.map((m) => ({
                key: m.start,
                label: fmtShortMonth(m.start),
                value: m.volume_kg,
              }))}
              format={volume}
              summary={`Volume by month in ${r.from.slice(0, 4)}: ${
                r.months
                  .filter((m) => m.volume_kg > 0)
                  .map((m) => `${fmtMonth(m.start).split(' ')[0]} ${volume(m.volume_kg)}`)
                  .join(', ') || 'none'
              }.`}
            />
          </Section>
        )}

        <Section
          header="Muscles"
          footer={
            shares.length === 0
              ? undefined
              : compare
                ? `Share of sets. The thin bar is ${before}.`
                : 'Share of sets.'
          }
        >
          {shares.length === 0 && <ListRow title={`No working sets this ${period}.`} />}
          {shares.map(([muscle, m]) => (
            <HBar
              key={muscle}
              label={label(muscle)}
              fraction={m.share / longest}
              previous={compare ? m.previous / longest : undefined}
              text={`${percent(m.share)}${compare ? ` (was ${percent(m.previous)})` : ''} · ${setsText(m.sets)}`}
            />
          ))}
        </Section>
      </div>
      <div>
        <Section
          header="Personal Records"
          footer={r.prs.length > 0 ? count(r.prs.length, 'record') : undefined}
        >
          {r.prs.length === 0 && <ListRow title={`No records this ${period}.`} />}
          {r.prs.map((p) => (
            <ListRow
              key={`${p.workout_id}-${p.exercise_id}-${p.kind}`}
              title={p.title}
              detail={`${RECORD_LABELS[p.kind]} · ${dayLabel(p.local_date, now)}`}
              value={recordValue(p.kind, p.value, units)}
              to="/fitness/workouts/$id"
              params={{ id: p.workout_id }}
            />
          ))}
        </Section>

        <Section header="Top Exercises">
          {r.top_exercises.length === 0 && <ListRow title={`No exercises this ${period}.`} />}
          {r.top_exercises.map((e) => (
            <ListRow
              key={e.exercise_id}
              title={e.title}
              detail={`${count(e.sessions, 'session')} · ${count(e.sets, 'set')}`}
              value={volume(e.volume_kg)}
              to="/fitness/exercises/$id"
              params={{ id: e.exercise_id }}
            />
          ))}
        </Section>
      </div>
    </Columns>
  );
}
