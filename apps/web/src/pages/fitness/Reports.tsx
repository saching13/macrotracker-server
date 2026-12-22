import { addDays, TREND_METRICS, type TrendMetric } from '@macrotracker/shared/fitness';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { BarChart, ShareBar } from '../../ui/charts';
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

export function ReportsPage() {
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
