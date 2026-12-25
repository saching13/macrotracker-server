import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addDays, body, type engine, insights, type Macros, type plan } from '../src/index.js';

/** Cases recorded from the Flutter app's own code (its revision is `source`). Numbers match bit for bit. */
interface Result {
  from: string | null;
  days: number;
  engine: string;
  intake: string;
  target: number[];
  adherence: string;
  weeks: insights.InsightsWeek[];
  avgIntake: Macros | null;
  avgTarget: Macros | null;
  avgExpenditureKcal: number | null;
  trendChangeKg: number | null;
  isEmpty: boolean;
}
interface InsightsCase {
  name: string;
  today: string;
  engine: { from: string | null; trendKg: number[]; expenditureKcal: number[] };
  intake: Record<string, Macros>;
  targets: (Macros & Pick<plan.TargetRow, 'effective_date' | 'weekday' | 'generated_at'>)[];
  results: Record<insights.Range, Result>;
}
interface Vectors {
  metrics: body.Metric[];
  groups: { key: string; label: string }[];
  ranges: Record<string, { min: number; max: number }>;
  maxPinned: number;
  settings: { raw: string | null; visible: string[]; pinned: string[] }[];
  series: {
    name: string;
    heightCm: number | null;
    rows: body.BodyMetricRow[];
    series: Record<string, body.MetricPoint[]>;
  }[];
  pointOnOrBefore: { series: body.MetricPoint[]; answers: Record<string, body.MetricPoint | null> };
  insightsRanges: { raw: string | null; range: insights.Range }[];
  adherence: { intake: number; target: number; adherence: insights.Adherence }[];
  insights: InsightsCase[];
}

const vectors = JSON.parse(
  readFileSync(new URL('../../../fixtures/body/body_vectors.json', import.meta.url), 'utf8'),
) as Vectors;

/** Differs on purpose: the app lists both values of a day. */
const TWO_ON_A_DAY = 'two on a day';
const ADHERENCE = { onTarget: 't', near: 'n', off: 'o' };

describe('the Flutter app’s measurements', () => {
  it('has the same metrics, groups and ranges, with labels in title case', () => {
    const lower = <T extends { label: string }>(all: readonly T[]) =>
      all.map((x) => ({ ...x, label: x.label.toLowerCase() }));
    expect(body.METRICS).toHaveLength(18);
    expect(lower(body.METRICS)).toEqual(lower(vectors.metrics));
    expect(lower(body.GROUPS)).toEqual(lower(vectors.groups));
    expect(body.METRIC_RANGE).toEqual(vectors.ranges);
    expect(body.MAX_PINNED).toBe(vectors.maxPinned);
  });

  it.each(vectors.settings)('settings: $raw', ({ raw, visible, pinned }) => {
    const every = body.METRICS.map((m) => m.key);
    expect(body.readVisible(raw)).toEqual(visible);
    // The app hides a metric and unpins it together, so it doesn't check.
    expect(body.readPinned(raw, every)).toEqual(pinned);
  });

  it.each(vectors.series.filter((c) => c.name !== TWO_ON_A_DAY))('series: $name', (c) => {
    expect(body.allSeries(c.rows, c.heightCm)).toEqual(c.series);
  });

  it('two on a day: the newest counts, where the app lists both', () => {
    const c = vectors.series.find((x) => x.name === TWO_ON_A_DAY)!;
    expect(c.series.waist!.map((p) => p.id)).toEqual(['old', 'new']);
    expect(body.allSeries(c.rows, c.heightCm).waist).toEqual([{ date: '2026-01-01', value: 92, id: 'new' }]);
  });

  it.each(Object.entries(vectors.pointOnOrBefore.answers))('on or before %s', (date, point) => {
    expect(body.pointOnOrBefore(vectors.pointOnOrBefore.series, date)).toEqual(point);
  });
});

describe('the Flutter app’s Insights', () => {
  it.each(vectors.insightsRanges)('range setting: $raw', ({ raw, range }) => {
    expect(insights.readRange(raw)).toBe(range);
  });

  it.each(vectors.adherence)('$intake of $target kcal is $adherence', (a) => {
    expect(insights.adherenceOf(a.intake, a.target)).toBe(a.adherence);
  });

  const runs = vectors.insights.flatMap((c) =>
    (Object.keys(c.results) as insights.Range[]).map((range) => [c.name, range, c] as const),
  );

  it('has every range of every case', () => {
    expect(vectors.insights).toHaveLength(9);
    expect(runs).toHaveLength(36);
  });

  it.each(runs)('%s: %s', (_name, range, c) => {
    const days = c.engine.trendKg.map((trendKg, i): engine.ReplayDay => ({
      date: addDays(c.engine.from!, i),
      scaleKg: null,
      trendKg,
      trendSdKg: 0.5,
      expenditureKcal: c.engine.expenditureKcal[i]!,
      expenditureSdKcal: 150,
      dataDriven: true,
    }));
    const targets = c.targets.map((t, i): plan.TargetRow => ({
      ...t,
      id: `t${i}`,
      expenditure_estimate: 2500,
      reason: 'check_in',
    }));
    const data = insights.build({ range, today: c.today, days, intake: c.intake, targets });

    const want = c.results[range];
    const { days: got, ...rest } = data;
    const marks = (has: (d: insights.InsightsDay) => boolean) =>
      got.map((d) => (has(d) ? 'x' : '-')).join('');
    expect({
      ...rest,
      from: got[0]?.date ?? null,
      days: got.length,
      engine: marks((d) => d.engine !== null),
      intake: marks((d) => d.intake !== null),
      adherence: got.map((d) => (d.adherence ? ADHERENCE[d.adherence] : '-')).join(''),
    }).toEqual({ ...without(want), range });

    const engineOn = new Map(days.map((d) => [d.date, d]));
    expect(got).toEqual(
      got.map((d, i) => {
        const date = addDays(want.from!, i);
        const target = c.targets[want.target[i]!];
        return {
          date,
          engine: engineOn.get(date) ?? null,
          intake: date === c.today ? null : (c.intake[date] ?? null),
          target: target ? macrosOf(target) : null,
          adherence: d.adherence,
        };
      }),
    );
  });
});

const macrosOf = ({ kcal, protein_g, carb_g, fat_g }: Macros): Macros => ({ kcal, protein_g, carb_g, fat_g });

/** The result but its targets, which are compared a day at a time. */
function without({ target: _, ...rest }: Result) {
  return rest;
}
