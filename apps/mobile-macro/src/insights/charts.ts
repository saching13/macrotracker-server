import type { ChartSeries } from '@macrotracker/native-ui';
import { addDays, type insights, type Macros, units } from '@macrotracker/shared';
import type { Energy } from '../ui/energy';
import { dateLabel, fullDate, MACROS, wholeNumber } from '../ui/format';
import type { WeightUnit } from '../ui/weight';

/* What Insights draws and says, from `InsightsData`, without a screen. */

type Data = insights.InsightsData;

/** With more days than this, the bars are weekly averages. */
const DAILY_LIMIT = 120;

/** The colors are the screen's. */
export interface ChartData {
  slots: string[];
  slotText: (slot: number) => string;
  endText: (slot: number) => string;
  initialSlot: number;
  series: Omit<ChartSeries, 'color'>[];
}

const lastWhere = <T>(all: readonly T[], is: (one: T) => boolean) => {
  const found = all.findLastIndex(is);
  return found === -1 ? all.length - 1 : found;
};

const CLOSENESS: Record<insights.Adherence, string> = {
  onTarget: 'Within 10% of target',
  near: '10–25% off target',
  off: 'Over 25% off target',
};

/** What was eaten beside the target and the expenditure, by day or by week. */
export function energyChart(data: Data, today: string, energy: Energy): ChartData & { weekly: boolean } {
  const unit = energy.unit === 'kJ' ? 'kj' : 'kcal';
  const weekly = data.days.length > DAILY_LIMIT;
  const all = weekly
    ? data.weeks
        .map((w) => ({
          date: w.start,
          eaten: w.avgIntakeKcal,
          target: w.avgTargetKcal,
          burned: w.avgExpenditureKcal,
          words: `Week of ${dateLabel(w.start, today)}, daily average`,
        }))
        .reverse()
    : data.days.map((d) => ({
        date: d.date,
        eaten: d.intake?.kcal ?? null,
        target: d.target?.kcal ?? null,
        burned: d.engine?.expenditureKcal ?? null,
        words: [dateLabel(d.date, today), d.adherence && CLOSENESS[d.adherence]].filter(Boolean).join(' · '),
      }));
  const values = (key: 'eaten' | 'target' | 'burned') =>
    all.map((a) => (a[key] === null ? null : units.kcalToDisplay(a[key], unit)));
  const text = (key: 'eaten' | 'target' | 'burned', none: string) => (slot: number) => {
    const kcal = all[slot]?.[key] ?? null;
    return kcal === null ? none : `${energy.format(kcal)} ${energy.unit}`;
  };
  const eaten = text('eaten', 'Not logged');
  return {
    weekly,
    slots: all.map((a) => a.date),
    slotText: (slot) => all[slot]?.words ?? '',
    endText: (slot) => dateLabel(all[slot]!.date, today),
    // Today isn't over, so the last day with food says more.
    initialSlot: lastWhere(all, (a) => a.eaten !== null),
    series: [
      {
        key: 'eaten',
        label: 'Eaten',
        kind: 'bars',
        values: values('eaten'),
        text: (slot) => (!weekly && all[slot]?.date === today ? 'Not over yet' : eaten(slot)),
      },
      {
        key: 'target',
        label: 'Target',
        kind: 'steps',
        values: values('target'),
        text: text('target', 'No target'),
      },
      {
        key: 'expenditure',
        label: 'Expenditure',
        kind: 'line',
        values: values('burned'),
        text: text('burned', 'No estimate'),
      },
    ],
  };
}

/** The weight trend, with the weigh-ins as dots. */
export function weightChart(data: Data, today: string, weight: WeightUnit): ChartData {
  const series = (
    key: string,
    label: string,
    kind: 'line' | 'dots',
    kgs: (number | null)[],
    none: string,
  ) => ({
    key,
    label,
    kind,
    values: kgs.map((kg) => (kg === null ? null : units.kgToDisplay(kg, weight.unit))),
    text: (slot: number) => {
      const kg = kgs[slot] ?? null;
      return kg === null ? none : weight.format(kg);
    },
  });
  const day = (slot: number) => dateLabel(data.days[slot]!.date, today);
  return {
    slots: data.days.map((d) => d.date),
    slotText: day,
    endText: day,
    initialSlot: data.days.length - 1,
    series: [
      series(
        'trend',
        'Trend',
        'line',
        data.days.map((d) => d.engine?.trendKg ?? null),
        'No trend',
      ),
      series(
        'weigh-in',
        'Weigh-In',
        'dots',
        data.days.map((d) => d.engine?.scaleKg ?? null),
        'None',
      ),
    ],
  };
}

/** How many days came how close to their target, of all that have food and a target above 0. */
export function countDays(data: Data): Record<insights.Adherence | 'all', number> {
  const count = { all: 0, onTarget: 0, near: 0, off: 0 };
  for (const { adherence } of data.days) {
    if (adherence === null) continue;
    count.all++;
    count[adherence]++;
  }
  return count;
}

export interface AverageRow {
  key: keyof Macros;
  title: string;
  color: 'calories' | 'protein' | 'carbs' | 'fat';
  text: string;
  /** How long the two bars are, 0 to 1. */
  eaten: number;
  target: number | null;
}

/** An average day: what was eaten beside the target. None when nothing was. */
export function averageRows({ avgIntake, avgTarget }: Data, energy: Energy): AverageRow[] {
  if (avgIntake === null) return [];
  const row = (
    of: Pick<AverageRow, 'key' | 'title' | 'color'>,
    most: number,
    format: (v: number) => string,
  ): AverageRow => {
    const share = (v: number) => (most > 0 ? v / most : 0);
    const eaten = avgIntake[of.key];
    const target = avgTarget?.[of.key] ?? null;
    return {
      key: of.key,
      title: of.title,
      color: of.color,
      text: target === null ? format(eaten) : `${format(eaten)}, target ${format(target)}`,
      eaten: share(eaten),
      target: target === null ? null : share(target),
    };
  };
  const most = (...keys: (keyof Macros)[]) =>
    Math.max(...keys.flatMap((k) => [avgIntake[k], avgTarget?.[k] ?? 0]));
  // Grams share a scale, so the three can be compared.
  const grams = most('protein_g', 'carb_g', 'fat_g');
  return [
    row(
      { key: 'kcal', title: 'Calories', color: 'calories' },
      most('kcal'),
      (v) => `${energy.format(v)} ${energy.unit}`,
    ),
    ...MACROS.map((m) => row(m, grams, (v) => `${wholeNumber(v)} g`)),
  ];
}

/** Newest first, without the empty ones from before the first entry. */
export const shownWeeks = (data: Data): insights.InsightsWeek[] =>
  data.weeks.filter((w) => w.loggedDays > 0 || w.avgExpenditureKcal !== null);

/** "Dec 21 – Dec 27", with the year when it isn't this one's. */
export function weekTitle(start: string, today: string): string {
  const end = addDays(start, 6);
  const [from, to, now] = [start, end, today].map((d) => d.slice(0, 4));
  const short = (date: string) => fullDate(date).split(',')[0]!;
  return `${from === to ? short(start) : fullDate(start)} – ${from === to && to === now ? short(end) : fullDate(end)}`;
}
