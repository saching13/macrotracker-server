import { addDays, MAX_DISTRIBUTION_SPAN_DAYS, type TrendMetric } from '@macrotracker/shared/fitness';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { today } from '../../format';
import { Columns, ErrorText, ListRow, Loading, Page, Section, Segmented } from '../../ui';
import { BarChart } from '../../ui/charts';
import {
  type FitSettings,
  fmtCount,
  fmtDate,
  fmtDuration,
  fmtShortMonth,
  fmtVolume,
  label,
  moduleOn,
  RECORD_LABELS,
  recordValue,
  useUnits,
} from './common';
import { shiftMonth } from './historyDates';
import { LastDaysSection, useOverview } from './LastDays';
import './progress.css';

export type Bucket = 'week' | 'month' | 'year';

const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
/** "1 set", "7.5 sets". */
export const amount = (n: number, one: string) => {
  const text = oneDecimal.format(n);
  return `${text} ${one}${text === '1' ? '' : 's'}`;
};

/** The first day of the 12 weeks up to this one; undefined until the week's first day is known. */
export function useTwelveWeeks() {
  const start = useOverview().data?.week_start;
  return start && addDays(start, -7 * 11);
}

// ── Ranges ending today ──

export type RangeKey = '7d' | 'week' | '30d' | '3m' | '1y' | 'all';
const DAYS = { '7d': 7, '30d': 30, '3m': 91, '1y': 365 } as const;

/** A range's days, as on the phone; "all" starts at the first workout, or as far back as the server compares. */
export function useStatRange(key: RangeKey): {
  range: { from: string; to: string } | undefined;
  error: Error | null;
} {
  const to = today();
  const overview = useOverview();
  const first = useQuery({
    queryKey: ['fitness', 'first-workout', to],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/stats/trend', { params: { query: { metric: 'workouts', bucket: 'year', to } } }),
      ),
    enabled: key === 'all',
  });
  if (key === 'all') {
    const earliest = addDays(to, 1 - MAX_DISTRIBUTION_SPAN_DAYS);
    const from = first.data && (first.data.from ?? to);
    return { range: from ? { from: from < earliest ? earliest : from, to } : undefined, error: first.error };
  }
  if (key === 'week') {
    const from = overview.data?.week_start;
    return { range: from ? { from, to } : undefined, error: overview.error };
  }
  return { range: { from: addDays(to, 1 - DAYS[key]), to }, error: null };
}

// ── A total by week, month or year ──

const metricText = (metric: TrendMetric, units: FitSettings) => (v: number) =>
  metric === 'duration'
    ? fmtDuration(v)
    : metric === 'volume'
      ? fmtVolume(v, units.unit_weight)
      : fmtCount(v);

const bucketLabel = (start: string, bucket: Bucket) =>
  bucket === 'week' ? fmtDate(start).slice(5) : bucket === 'month' ? fmtShortMonth(start) : start.slice(0, 4);

/** 12 weeks, 12 months, or every year since the first workout. */
export function TrendChart({ metric, bucket }: { metric: TrendMetric; bucket: Bucket }) {
  const to = today();
  const units = useUnits();
  const overview = useOverview();
  const weeks = useTwelveWeeks();
  const from =
    bucket === 'week' ? weeks : bucket === 'month' ? `${shiftMonth(to.slice(0, 7), -11)}-01` : undefined;
  const trend = useQuery({
    queryKey: ['fitness', 'trend', metric, bucket, from, to],
    queryFn: () =>
      unwrap(api.GET('/fitness/v1/stats/trend', { params: { query: { metric, bucket, from, to } } })),
    enabled: bucket !== 'week' || !!weeks,
  });
  const points = trend.data?.points.map((p) => ({
    key: p.start,
    label: bucketLabel(p.start, bucket),
    value: p.value,
  }));
  // Without the overview there are no weeks to ask for, and the page says why.
  const blocked = bucket === 'week' && !weeks && overview.isError;
  const format = metricText(metric, units);
  const name = label(metric);
  const nothing =
    overview.data?.total_workouts === 0 ? 'workouts' : metric === 'duration' ? 'workout time' : metric;
  return (
    <div className="progress-chart">
      <ErrorText error={trend.error} />
      {!points && !trend.error && !blocked && <Loading />}
      {points &&
        (points.some((p) => p.value > 0) ? (
          <BarChart
            points={points}
            format={format}
            summary={`${name} per ${bucket}, last ${amount(points.length, bucket)}: ${format(
              points.reduce((n, p) => n + p.value, 0),
            )} in all, ${format(points.at(-1)!.value)} this ${bucket}.`}
          />
        ) : (
          <p className="chart-empty">
            No {nothing} {bucket === 'year' ? 'yet' : `in the last 12 ${bucket}s`}.
          </p>
        ))}
    </div>
  );
}

// ── The page ──

const METRICS = [
  { value: 'duration', label: 'Duration' },
  { value: 'volume', label: 'Volume' },
  { value: 'reps', label: 'Reps' },
] as const;
type Metric = (typeof METRICS)[number]['value'];

/** "3.4 hours", "12,345 kg", "1 rep". */
function weekFigure(week: Schemas['FitTotals'], metric: Metric, unit: string) {
  if (metric === 'duration') return amount(Math.round(week.duration_s / 360) / 10, 'hour');
  if (metric === 'volume') return fmtVolume(week.volume_kg, unit);
  return `${fmtCount(week.reps)} ${week.reps === 1 ? 'rep' : 'reps'}`;
}

export function ProgressPage() {
  const units = useUnits();
  const overview = useOverview();
  const [metric, setMetric] = useState<Metric>('duration');
  const o = overview.data;
  return (
    <Page title="Progress">
      <ErrorText error={overview.error} />
      <Columns>
        <div>
          <Section>
            <div>
              <div className="progress-head">
                {o && <h2>{weekFigure(o.this_week, metric, units.unit_weight)} this week</h2>}
                <Segmented label="Chart" value={metric} options={METRICS} onChange={setMetric} />
              </div>
              <TrendChart metric={metric} bucket="week" />
            </div>
          </Section>
          {o && <LastDaysSection overview={o} streak />}
        </div>
        <div>
          <Section>
            <ListRow title="Muscles" to="/fitness/muscles" />
            <ListRow title="Statistics" to="/fitness/statistics" />
            {moduleOn(units, 'body') && <ListRow title="Measurements" to="/fitness/measures" />}
            <ListRow title="Reports" to="/fitness/reports" />
          </Section>
          {o && (
            <div className="progress-rows" data-testid="profile-header">
              <Section header="All Time">
                <ListRow title="Total Workouts" value={fmtCount(o.total_workouts)} />
                <ListRow
                  title="Lifetime Volume"
                  value={fmtVolume(o.lifetime.volume_kg, units.unit_weight)}
                  testId="lifetime"
                />
              </Section>
            </div>
          )}
          <RecentRecords units={units} />
        </div>
      </Columns>
    </Page>
  );
}

function RecentRecords({ units }: { units: FitSettings }) {
  const date = today();
  const recent = useQuery({
    queryKey: ['fitness', 'summary', date, 4],
    queryFn: () => unwrap(api.GET('/fitness/v1/summary', { params: { query: { today: date, weeks: 4 } } })),
  });
  const records = recent.data?.prs.slice(-8).reverse();
  return (
    <>
      <ErrorText error={recent.error} />
      {(records || !recent.error) && (
        <div className="progress-rows">
          <Section header="Recent Records">
            {!records && <Loading />}
            {records?.length === 0 && <ListRow title="No records in the last 4 weeks." />}
            {records?.map((p) => (
              <ListRow
                key={`${p.workout_id}-${p.exercise_id}-${p.kind}`}
                title={p.title}
                detail={`${RECORD_LABELS[p.kind]} · ${fmtDate(p.local_date)}`}
                value={recordValue(p.kind, p.value, units)}
                to="/fitness/workouts/$id"
                params={{ id: p.workout_id }}
                testId="recent-pr"
              />
            ))}
          </Section>
        </div>
      )}
    </>
  );
}
