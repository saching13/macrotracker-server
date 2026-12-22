import { TREND_METRICS, type TrendMetric } from '@macrotracker/shared/fitness';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { today } from '../../format';
import { Columns, ErrorText, ListRow, Loading, Page, PickerRow, Section, Segmented } from '../../ui';
import { HBar } from '../../ui/charts';
import { energyText, useEnergyUnit } from '../macro/shared';
import { fmtCount, fmtDateYear, fmtDuration, fmtVolume, fmtWeight, label, useUnits } from './common';
import { useOverview } from './LastDays';
import { amount, type Bucket, type RangeKey, TrendChart, useStatRange } from './Progress';
import './progress.css';

const METRICS = TREND_METRICS.map((value) => ({ value, label: label(value) }));
const BUCKETS: readonly { value: Bucket; label: string }[] = [
  { value: 'week', label: 'By Week' },
  { value: 'month', label: 'By Month' },
  { value: 'year', label: 'By Year' },
];
type StatisticsRange = Extract<RangeKey, '30d' | '3m' | '1y' | 'all'>;
const RANGES: readonly { value: StatisticsRange; label: string }[] = [
  { value: '30d', label: '30 Days' },
  { value: '3m', label: '3 Months' },
  { value: '1y', label: 'Year' },
  { value: 'all', label: 'All' },
];

export function StatisticsPage() {
  const overview = useOverview();
  const [key, setKey] = useState<StatisticsRange>('30d');
  const { range, error: rangeError } = useStatRange(key);
  return (
    <Page title="Statistics" back={{ to: '/fitness/progress', label: 'Progress' }}>
      <ErrorText error={overview.error} />
      <Columns>
        <div>
          <Trend />
        </div>
        {overview.data && (
          <div className="progress-rows">
            <TotalsSection header="Last 7 Days" totals={overview.data.last_7_days.totals} />
            <TotalsSection header="Lifetime" totals={overview.data.lifetime} />
          </div>
        )}
      </Columns>
      <Segmented label="Range" value={key} options={RANGES} onChange={setKey} />
      <ErrorText error={rangeError} />
      {(range || !rangeError) && (
        <>
          {/* All time has nothing before it to compare with. */}
          <MuscleShares range={range} compare={key !== 'all'} />
          <Columns>
            <div>
              <MainExercises range={range} />
            </div>
            <div>
              <Eating />
            </div>
          </Columns>
        </>
      )}
    </Page>
  );
}

function Trend() {
  const [metric, setMetric] = useState<TrendMetric>('volume');
  const [bucket, setBucket] = useState<Bucket>('week');
  return (
    <Section header="Trend">
      <PickerRow title="Measure" value={metric} options={METRICS} onChange={setMetric} />
      <div>
        <div className="progress-head">
          <Segmented label="Trend" value={bucket} options={BUCKETS} onChange={setBucket} />
        </div>
        <TrendChart metric={metric} bucket={bucket} />
      </div>
    </Section>
  );
}

function TotalsSection({ header, totals: t }: { header: string; totals: Schemas['FitTotals'] }) {
  const units = useUnits();
  return (
    <Section header={header}>
      <ListRow title="Workouts" value={fmtCount(t.workouts)} />
      <ListRow
        title="Duration"
        value={t.duration_s < 360_000 ? fmtDuration(t.duration_s) : `${fmtCount(t.duration_s / 3600)} hours`}
      />
      <ListRow title="Volume" value={fmtVolume(t.volume_kg, units.unit_weight)} />
      <ListRow title="Sets" value={fmtCount(t.sets)} />
      <ListRow title="Reps" value={fmtCount(t.reps)} />
    </Section>
  );
}

// ── For the range ──

type Range = { from: string; to: string } | undefined;

const SHARES = [
  { value: 'sets', label: 'Sets' },
  { value: 'volume', label: 'Volume' },
  { value: 'workouts', label: 'Workouts' },
  { value: 'duration', label: 'Duration' },
] as const;
type Share = (typeof SHARES)[number]['value'];

/** How many muscles show before Show All. */
const TOP = 6;
const percent = (share: number) => `${Math.round(share * 100)}%`;

/** Sets per muscle, and each muscle's share against the same number of days before. */
function MuscleShares({ range, compare }: { range: Range; compare: boolean }) {
  const [all, setAll] = useState(false);
  const [share, setShare] = useState<Share>('sets');
  const against = compare ? 'previous' : 'none';
  const distribution = useQuery({
    queryKey: ['fitness', 'distribution', range?.from, range?.to, against],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/stats/muscles/distribution', {
          params: { query: { ...range!, compare: against } },
        }),
      ),
    enabled: !!range,
    placeholderData: keepPreviousData,
  });
  const { data, error } = distribution;
  if (!data) return error ? <ErrorText error={error} /> : <Loading />;

  const sets = data.current.muscles.filter((m) => m.sets > 0);
  const most = sets[0]?.sets ?? 0;

  const now = new Map(data.current.muscles.map((m) => [m.muscle, m.share[share]]));
  const before = new Map(data.previous?.muscles.map((m) => [m.muscle, m.share[share]]));
  const compared = [...before.values()].some((n) => n > 0);
  const rows = [...new Set([...now.keys(), ...before.keys()])]
    .map((muscle) => ({ muscle, now: now.get(muscle) ?? 0, before: before.get(muscle) ?? 0 }))
    .filter((r) => r.now > 0 || r.before > 0)
    .sort((a, b) => b.now - a.now || b.before - a.before);
  const longest = Math.max(0, ...rows.flatMap((r) => [r.now, r.before]));

  return (
    <div className={distribution.isPlaceholderData ? 'progress-stale' : undefined}>
      <ErrorText error={error} />
      <Columns>
        <div>
          <Section
            header="Sets per Muscle"
            footer="A set counts 1 for its main muscle and ½ for each secondary one. Warm-ups don’t count."
          >
            {sets.length === 0 ? (
              <ListRow title="No working sets in this range." />
            ) : (
              <div className="progress-bars">
                {(all ? sets : sets.slice(0, TOP)).map((m) => (
                  <HBar
                    key={m.muscle}
                    label={label(m.muscle)}
                    fraction={m.sets / most}
                    text={amount(m.sets, 'set')}
                  />
                ))}
              </div>
            )}
            {sets.length > TOP && (
              <ListRow title={all ? 'Show Less' : 'Show All'} action onPress={() => setAll(!all)} />
            )}
          </Section>
        </div>
        <div>
          <Section
            header="Muscle Distribution"
            footer={compared && 'The thin bar is the same number of days before.'}
          >
            <div>
              <div className="progress-head">
                <Segmented label="Share of" value={share} options={SHARES} onChange={setShare} />
              </div>
              {rows.length === 0 ? (
                <p className="chart-empty">
                  {sets.length === 0 ? 'Nothing trained in this range.' : `No ${share} in this range.`}
                </p>
              ) : (
                <div className="progress-bars">
                  {rows.map((r) => (
                    <HBar
                      key={r.muscle}
                      label={label(r.muscle)}
                      fraction={r.now / longest}
                      previous={compared ? r.before / longest : undefined}
                      text={compared ? `${percent(r.now)} (was ${percent(r.before)})` : percent(r.now)}
                    />
                  ))}
                </div>
              )}
            </div>
          </Section>
        </div>
      </Columns>
    </div>
  );
}

function MainExercises({ range }: { range: Range }) {
  const units = useUnits();
  const main = useQuery({
    queryKey: ['fitness', 'main-exercises', range?.from, range?.to],
    queryFn: () =>
      unwrap(api.GET('/fitness/v1/stats/main-exercises', { params: { query: { ...range!, limit: 10 } } })),
    enabled: !!range,
    placeholderData: keepPreviousData,
  });
  const exercises = main.data?.exercises;
  return (
    <>
      <ErrorText error={main.error} />
      {(exercises || !main.error) && (
        <div className={main.isPlaceholderData ? 'progress-stale' : undefined}>
          <Section header="Main Exercises">
            {!exercises && <Loading />}
            {exercises?.length === 0 && <ListRow title="No exercises in this range." />}
            {exercises?.map((e) => (
              <ListRow
                key={e.exercise_id}
                title={e.title}
                detail={[
                  amount(e.sessions, 'session'),
                  amount(e.sets, 'set'),
                  ...(e.best_e1rm_kg === null
                    ? []
                    : [`best 1RM ${fmtWeight(e.best_e1rm_kg, units.unit_weight)}`]),
                  `last ${fmtDateYear(e.last_date)}`,
                ].join(' · ')}
                to="/fitness/exercises/$id"
                params={{ id: e.exercise_id }}
              />
            ))}
          </Section>
        </div>
      )}
    </>
  );
}

// ── Training and the diary ──

function Eating() {
  const date = today();
  const energy = useEnergyUnit();
  const summary = useQuery({
    queryKey: ['fitness', 'summary', date, 12],
    queryFn: () => unwrap(api.GET('/fitness/v1/summary', { params: { query: { today: date, weeks: 12 } } })),
  });
  const n = summary.data?.nutrition;
  const row = (title: string, a: Schemas['FitNutritionAverages']) => (
    <ListRow
      title={title}
      detail={[
        ...(a.avg_kcal === null ? [] : [energyText(a.avg_kcal, energy)]),
        ...(a.avg_protein_g === null ? [] : [`${fmtCount(a.avg_protein_g)} g protein`]),
        ...(a.avg_protein_g_per_kg === null ? [] : [`${a.avg_protein_g_per_kg.toFixed(1)} g/kg`]),
      ].join(' · ')}
      value={amount(a.days, 'day')}
    />
  );
  return (
    <>
      <ErrorText error={summary.error} />
      {(n || !summary.error) && (
        <Section
          header="Eating on Training Days"
          footer="Averages of the fully logged diary days in the last 12 weeks."
        >
          {!n && <Loading />}
          {n && n.training_days.days + n.rest_days.days === 0 && (
            <ListRow title="No fully logged diary days in the last 12 weeks." />
          )}
          {n && n.training_days.days + n.rest_days.days > 0 && (
            <>
              {row('Training Days', n.training_days)}
              {row('Rest Days', n.rest_days)}
            </>
          )}
        </Section>
      )}
    </>
  );
}
