import { addDays, TREND_METRICS, type TrendMetric } from '@macrotracker/shared/fitness';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { BarChart, ShareBar } from '../../components/charts';
import { OrbLoader, Section } from '../../components/ui';
import { today } from '../../format';
import {
  type FitSettings,
  fmtCount,
  fmtDate,
  fmtDateYear,
  fmtDuration,
  fmtMonth,
  fmtShortMonth,
  fmtVolume,
  fmtWeight,
  label,
  moduleOn,
  RECORD_LABELS,
  recordValue,
  useUnits,
} from './common';

type Totals = Schemas['FitTotals'];

function TotalsGrid({ totals, units, previous }: { totals: Totals; units: FitSettings; previous?: Totals }) {
  const delta = (a: number, b: number | undefined) => {
    if (b === undefined || b === 0) return null;
    const pct = Math.round(((a - b) / b) * 100);
    return <span className="secondary small"> {pct >= 0 ? `+${pct}` : pct}%</span>;
  };
  return (
    <div className="stat-grid four">
      <div className="card stat">
        <div className="value numeric">
          {totals.workouts}
          {delta(totals.workouts, previous?.workouts)}
        </div>
        <div className="secondary small">Workouts</div>
      </div>
      <div className="card stat">
        <div className="value numeric">
          {fmtDuration(totals.duration_s)}
          {delta(totals.duration_s, previous?.duration_s)}
        </div>
        <div className="secondary small">Duration</div>
      </div>
      <div className="card stat">
        <div className="value numeric">
          {fmtVolume(totals.volume_kg, units.unit_weight)}
          {delta(totals.volume_kg, previous?.volume_kg)}
        </div>
        <div className="secondary small">Volume</div>
      </div>
      <div className="card stat">
        <div className="value numeric">
          {fmtCount(totals.sets)}
          {delta(totals.sets, previous?.sets)}
        </div>
        <div className="secondary small">Sets</div>
      </div>
    </div>
  );
}

export function ProgressPage() {
  const date = today();
  const units = useUnits();
  const overview = useQuery({
    queryKey: ['fitness', 'overview', date],
    queryFn: () => unwrap(api.GET('/fitness/v1/stats/overview', { params: { query: { today: date } } })),
  });
  return (
    <>
      <h1>Progress</h1>
      {overview.isPending ? (
        <OrbLoader message="Working out your stats…" />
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
          <h2 className="section-header">Last 7 days</h2>
          <TotalsGrid totals={overview.data.last_7_days.totals} units={units} />
          <h2 className="section-header">Lifetime</h2>
          <div className="stat-grid four" data-testid="lifetime">
            <div className="card stat">
              <div className="value numeric">
                {fmtVolume(overview.data.lifetime.volume_kg, units.unit_weight)}
              </div>
              <div className="secondary small">Lifted</div>
            </div>
            <div className="card stat">
              <div className="value numeric">{overview.data.lifetime.workouts}</div>
              <div className="secondary small">Workouts</div>
            </div>
            <div className="card stat">
              <div className="value numeric">{fmtCount(overview.data.lifetime.reps)}</div>
              <div className="secondary small">Reps</div>
            </div>
            <div className="card stat">
              <div className="value numeric">{Math.round(overview.data.lifetime.duration_s / 3600)} h</div>
              <div className="secondary small">Hours</div>
            </div>
          </div>
        </>
      )}
      <ProfileChart />
      <WeekAndRecords />
      <Trend />
      <MuscleSets />
      <Distribution />
      <Recovery />
      <MainExercises />
      <Section>
        <Link className="row" to="/fitness/calendar">
          <span className="grow">Calendar</span>
          <span aria-hidden="true">›</span>
        </Link>
        {moduleOn(units, 'body') && (
          <Link className="row" to="/fitness/measures">
            <span className="grow">Measures</span>
            <span aria-hidden="true">›</span>
          </Link>
        )}
      </Section>
      <TrainingNutrition />
      <Reports />
    </>
  );
}

function WeekAndRecords() {
  const units = useUnits();
  const date = today();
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
function ProfileChart() {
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

const BUCKET_DAYS = { week: 7 * 12, month: 365, year: 365 * 10 } as const;

function trendFormat(metric: TrendMetric, units: FitSettings) {
  return (v: number) =>
    metric === 'duration'
      ? fmtDuration(v)
      : metric === 'volume'
        ? fmtVolume(v, units.unit_weight)
        : fmtCount(v);
}

function bucketLabel(start: string, bucket: 'week' | 'month' | 'year') {
  return bucket === 'week'
    ? fmtDate(start).slice(5)
    : bucket === 'month'
      ? fmtShortMonth(start)
      : start.slice(0, 4);
}

function Trend() {
  const units = useUnits();
  const date = today();
  const [metric, setMetric] = useState<TrendMetric>('volume');
  const [bucket, setBucket] = useState<'week' | 'month' | 'year'>('week');
  const from = addDays(date, -BUCKET_DAYS[bucket] + 1);
  const trend = useQuery({
    queryKey: ['fitness', 'trend', metric, bucket, from, date],
    queryFn: () =>
      unwrap(api.GET('/fitness/v1/stats/trend', { params: { query: { metric, bucket, from, to: date } } })),
  });
  const format = trendFormat(metric, units);
  const points = (trend.data?.points ?? []).map((p) => ({
    key: p.start,
    label: bucketLabel(p.start, bucket),
    value: p.value,
  }));
  return (
    <Section header="Trend">
      <div className="row wrap">
        <select
          className="input compact"
          aria-label="Trend metric"
          value={metric}
          onChange={(e) => setMetric(e.target.value as TrendMetric)}
        >
          {TREND_METRICS.map((m) => (
            <option key={m} value={m}>
              {label(m)}
            </option>
          ))}
        </select>
        <div className="segmented" role="group" aria-label="Trend bucket">
          {(['week', 'month', 'year'] as const).map((b) => (
            <button key={b} type="button" aria-pressed={bucket === b} onClick={() => setBucket(b)}>
              {label(b)}
            </button>
          ))}
        </div>
      </div>
      {trend.isPending ? (
        <OrbLoader />
      ) : (
        <BarChart
          points={points}
          format={format}
          summary={`${label(metric)} per ${bucket}, ${points.length} ${bucket}s; latest ${format(points.at(-1)?.value ?? 0)}.`}
        />
      )}
    </Section>
  );
}

function MuscleSets() {
  const date = today();
  const from = addDays(date, -7 * 12 + 1);
  const sets = useQuery({
    queryKey: ['fitness', 'muscle-sets', from, date],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/stats/muscles/sets', { params: { query: { bucket: 'week', from, to: date } } }),
      ),
  });
  const series = (sets.data?.series ?? [])
    .map((s) => ({ ...s, total: s.points.reduce((a, p) => a + p.value, 0) }))
    .filter((s) => s.total > 0)
    .sort((a, b) => b.total - a.total);
  return (
    <Section
      header="Sets per muscle (12 weeks)"
      footer="Primary muscles count a set each, secondary half a set."
    >
      {sets.isPending && <OrbLoader />}
      {series.map((s) => {
        const max = Math.max(...s.points.map((p) => p.value), 1);
        return (
          <div className="row" key={s.muscle}>
            <span className="muscle-name">{label(s.muscle)}</span>
            <span className="grow mini-bars" aria-hidden="true">
              {s.points.map((p) => (
                <span
                  key={p.start}
                  style={{ height: `${(p.value / max) * 100}%` }}
                  title={`${p.start}: ${p.value}`}
                />
              ))}
            </span>
            <span className="numeric small">
              {Math.round((s.total / s.points.length) * 10) / 10}
              <span className="secondary"> /wk</span>
            </span>
          </div>
        );
      })}
      {sets.isSuccess && series.length === 0 && (
        <div className="row secondary">No sets in the last 12 weeks.</div>
      )}
    </Section>
  );
}

const SHARES = [
  { key: 'sets', label: 'Sets' },
  { key: 'volume', label: 'Volume' },
  { key: 'workouts', label: 'Workouts' },
  { key: 'duration', label: 'Duration' },
] as const;

function Distribution() {
  const date = today();
  const [days, setDays] = useState(30);
  const [share, setShare] = useState<(typeof SHARES)[number]['key']>('sets');
  const from = addDays(date, -days + 1);
  const dist = useQuery({
    queryKey: ['fitness', 'distribution', from, date],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/stats/muscles/distribution', {
          params: { query: { from, to: date, compare: 'previous' } },
        }),
      ),
  });
  const previous = new Map(dist.data?.previous?.muscles.map((m) => [m.muscle, m.share[share]]) ?? []);
  const muscles = (dist.data?.current.muscles ?? [])
    .filter((m) => m.share[share] > 0)
    .sort((a, b) => b.share[share] - a.share[share]);
  return (
    <Section header="Muscle distribution" footer="The mark shows the previous period of the same length.">
      <div className="row wrap">
        <div className="segmented" role="group" aria-label="Distribution measure">
          {SHARES.map((s) => (
            <button key={s.key} type="button" aria-pressed={share === s.key} onClick={() => setShare(s.key)}>
              {s.label}
            </button>
          ))}
        </div>
        <select
          className="input compact"
          aria-label="Distribution range"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          <option value={30}>30 days</option>
          <option value={90}>3 months</option>
          <option value={365}>Year</option>
        </select>
      </div>
      {dist.isPending && <OrbLoader />}
      {muscles.map((m) => (
        <div className="row" key={m.muscle}>
          <span className="muscle-name">{label(m.muscle)}</span>
          <span className="grow">
            <ShareBar value={m.share[share]} previous={previous.get(m.muscle) ?? 0} />
          </span>
          <span className="numeric small">{Math.round(m.share[share] * 100)}%</span>
        </div>
      ))}
      {dist.isSuccess && muscles.length === 0 && (
        <div className="row secondary">Nothing trained in this range.</div>
      )}
    </Section>
  );
}

function Recovery() {
  // Hour-sensitive: the current instant, to the minute so the key stays put.
  const [now] = useState(() => {
    const d = new Date();
    d.setSeconds(0, 0);
    return d.toISOString();
  });
  const rec = useQuery({
    queryKey: ['fitness', 'recovery', now],
    queryFn: () => unwrap(api.GET('/fitness/v1/stats/muscles/recovery', { params: { query: { now } } })),
  });
  const muscles = (rec.data?.muscles ?? [])
    .filter((m) => m.last_trained_at)
    .sort((a, b) => a.score - b.score);
  return (
    <Section
      header="Recovery"
      footer="A planning hint from recent sets and time since: 0 just trained hard, 100 fresh."
    >
      {rec.isPending && <OrbLoader />}
      {muscles.map((m) => (
        <div className="row" key={m.muscle}>
          <span className="muscle-name">{label(m.muscle)}</span>
          <span className="grow">
            <ShareBar
              value={m.score / 100}
              color={`color-mix(in srgb, var(--carb) ${m.score}%, var(--danger))`}
            />
          </span>
          <span className="numeric small">
            {m.score}
            <span className="secondary"> · {m.hours_since != null ? fmtHours(m.hours_since) : '–'}</span>
          </span>
        </div>
      ))}
      {rec.isSuccess && muscles.length === 0 && <div className="row secondary">Every muscle is fresh.</div>}
    </Section>
  );
}

const fmtHours = (h: number) => (h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} d ago`);

function MainExercises() {
  const units = useUnits();
  const date = today();
  const from = addDays(date, -89);
  const main = useQuery({
    queryKey: ['fitness', 'main-exercises', from, date],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/stats/main-exercises', { params: { query: { from, to: date, limit: 8 } } }),
      ),
  });
  return (
    <Section header="Main exercises (3 months)">
      {main.isPending && <OrbLoader />}
      {main.data?.exercises.map((e) => (
        <Link key={e.exercise_id} className="row" to="/fitness/exercises/$id" params={{ id: e.exercise_id }}>
          <span className="grow">
            <div className="name">{e.title}</div>
            <div className="secondary small">
              {e.sessions} sessions · {e.sets} sets · last {fmtDate(e.last_date)}
            </div>
          </span>
          {e.best_e1rm_kg != null && (
            <span className="numeric small">1RM {fmtWeight(e.best_e1rm_kg, units.unit_weight)}</span>
          )}
        </Link>
      ))}
      {main.isSuccess && main.data.exercises.length === 0 && (
        <div className="row secondary">No exercises yet.</div>
      )}
    </Section>
  );
}

function TrainingNutrition() {
  const date = today();
  const summary = useQuery({
    queryKey: ['fitness', 'summary', date, 12],
    queryFn: () => unwrap(api.GET('/fitness/v1/summary', { params: { query: { today: date, weeks: 12 } } })),
  });
  const n = summary.data?.nutrition;
  if (!n || (n.training_days.days === 0 && n.rest_days.days === 0)) return null;
  const row = (name: string, a: Schemas['FitNutritionAverages']) => (
    <div className="row">
      <span className="grow">
        {name} <span className="secondary small">({a.days} days)</span>
      </span>
      {a.days === 0 ? (
        <span className="secondary small">No logged days</span>
      ) : (
        <span className="numeric small">
          {a.avg_kcal != null ? `${Math.round(a.avg_kcal)} kcal` : '–'} ·{' '}
          {a.avg_protein_g != null ? `${Math.round(a.avg_protein_g)} g protein` : '–'}
          {a.avg_protein_g_per_kg != null && ` · ${a.avg_protein_g_per_kg.toFixed(1)} g/kg`}
        </span>
      )}
    </div>
  );
  return (
    <Section header="Eating on training days (12 weeks)" footer="Fully logged diary days only.">
      {row('Training days', n.training_days)}
      {row('Rest days', n.rest_days)}
    </Section>
  );
}

function Reports() {
  const date = today();
  const navigate = useNavigate();
  const lastMonth = addDays(`${date.slice(0, 7)}-01`, -1).slice(0, 7);
  const [month, setMonth] = useState(lastMonth);
  const year = Number(date.slice(0, 4));
  return (
    <Section header="Reports">
      <form
        className="row wrap"
        onSubmit={(e) => {
          e.preventDefault();
          if (/^\d{4}-\d{2}$/.test(month))
            void navigate({
              to: '/fitness/reports/$period/$date',
              params: { period: 'month', date: `${month}-01` },
            });
        }}
      >
        <span className="grow">Monthly report</span>
        <input
          className="input compact"
          type="month"
          aria-label="Report month"
          value={month}
          max={date.slice(0, 7)}
          onChange={(e) => setMonth(e.target.value)}
        />
        <button className="button tonal" type="submit">
          Open
        </button>
      </form>
      {[year, year - 1, year - 2].map((y) => (
        <Link
          key={y}
          className="row"
          to="/fitness/reports/$period/$date"
          params={{ period: 'year', date: `${y}-01-01` }}
        >
          <span className="grow">{y === year ? `${y} so far` : `${y} in review`}</span>
          <span aria-hidden="true">›</span>
        </Link>
      ))}
    </Section>
  );
}

export function ReportPage() {
  const { period, date } = useParams({ from: '/fitness/reports/$period/$date' });
  const units = useUnits();
  const p = period === 'year' ? 'year' : 'month';
  const report = useQuery({
    queryKey: ['fitness', 'report', p, date],
    queryFn: () => unwrap(api.GET('/fitness/v1/stats/report', { params: { query: { period: p, date } } })),
  });
  if (report.isPending) return <OrbLoader message="Putting the report together…" />;
  if (report.isError) return <p className="error">{report.error.message}</p>;
  const r = report.data;
  const sharePrev = new Map(r.muscles.previous.map((m) => [m.muscle, m.share.sets]));
  return (
    <>
      <p>
        <Link className="button plain" to="/fitness/progress">
          ‹ Progress
        </Link>
      </p>
      <h1>{p === 'year' ? `${r.from.slice(0, 4)} in review` : fmtMonth(r.from)}</h1>
      <p className="secondary">
        {fmtDateYear(r.from)} – {fmtDateYear(r.to)} · {r.workout_days.length} training days · longest streak{' '}
        {r.longest_streak_weeks} weeks
        {r.busiest_month && ` · busiest month ${fmtMonth(r.busiest_month)}`}
      </p>
      <TotalsGrid totals={r.totals} previous={r.previous.totals} units={units} />
      <p className="footer">Against the previous {p}.</p>

      {p === 'year' && r.months.length > 0 && (
        <Section header="By month">
          <BarChart
            points={r.months.map((m) => ({
              key: m.start,
              label: fmtShortMonth(m.start),
              value: m.volume_kg,
            }))}
            format={(v) => fmtVolume(v, units.unit_weight)}
            summary={`Volume per month in ${r.from.slice(0, 4)}.`}
          />
        </Section>
      )}

      <Section header="Muscles (share of sets)">
        {r.muscles.current
          .filter((m) => m.sets > 0)
          .sort((a, b) => b.share.sets - a.share.sets)
          .map((m) => (
            <div className="row" key={m.muscle}>
              <span className="muscle-name">{label(m.muscle)}</span>
              <span className="grow">
                <ShareBar value={m.share.sets} previous={sharePrev.get(m.muscle) ?? 0} />
              </span>
              <span className="numeric small">{Math.round(m.sets * 10) / 10} sets</span>
            </div>
          ))}
        {r.muscles.current.length === 0 && <div className="row secondary">No training this {p}.</div>}
      </Section>

      <Section header={`Records (${r.prs.length})`}>
        {r.prs.map((x) => (
          <Link
            key={`${x.workout_id}-${x.exercise_id}-${x.kind}`}
            className="row"
            to="/fitness/workouts/$id"
            params={{ id: x.workout_id }}
          >
            <span className="badge pr">PR</span>
            <span className="grow">
              <div className="name">{x.title}</div>
              <div className="secondary small">
                {RECORD_LABELS[x.kind]} · {fmtDate(x.local_date)}
              </div>
            </span>
            <strong className="numeric">{recordValue(x.kind, x.value, units)}</strong>
          </Link>
        ))}
        {r.prs.length === 0 && <div className="row secondary">No records this {p}.</div>}
      </Section>

      <Section header="Top exercises">
        {r.top_exercises.map((e) => (
          <Link
            key={e.exercise_id}
            className="row"
            to="/fitness/exercises/$id"
            params={{ id: e.exercise_id }}
          >
            <span className="grow">
              <div className="name">{e.title}</div>
              <div className="secondary small">
                {e.sessions} sessions · {e.sets} sets
              </div>
            </span>
            <span className="numeric small">{fmtVolume(e.volume_kg, units.unit_weight)}</span>
          </Link>
        ))}
        {r.top_exercises.length === 0 && <div className="row secondary">Nothing logged.</div>}
      </Section>
    </>
  );
}
