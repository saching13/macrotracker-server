// What the Insights screen draws, from the engine's days, the diary and the
// targets. Pure. fixtures/body holds the Flutter app's results;
// test/body-golden.test.ts must reproduce them.
import type { Macros } from '../diary.js';
import { fromDay, toDay, weekdayOf } from '../engine/local-date.js';
import type { ReplayDay } from '../engine/replay.js';
import type { TargetRow } from '../plan/rows.js';

/** As stored in the `insights_range` setting. */
export type Range = 'days30' | 'days90' | 'year' | 'all';

/** Null: everything since the first entry. */
const RANGE_DAYS: Record<Range, number | null> = { days30: 30, days90: 90, year: 365, all: null };

export const readRange = (raw: string | null): Range =>
  raw !== null && Object.hasOwn(RANGE_DAYS, raw) ? (raw as Range) : 'days30';

/** Within 10% of the target, within 25%, or further off. */
export type Adherence = 'onTarget' | 'near' | 'off';

export function adherenceOf(intakeKcal: number, targetKcal: number): Adherence {
  const off = Math.abs(intakeKcal - targetKcal) / targetKcal;
  if (off <= 0.1) return 'onTarget';
  return off <= 0.25 ? 'near' : 'off';
}

export interface InsightsDay {
  date: string;
  /** Null before the first weigh-in. */
  engine: ReplayDay | null;
  /** Null when nothing was logged, and today, which isn't over. */
  intake: Macros | null;
  target: Macros | null;
  /** Null without food, or a target above 0. */
  adherence: Adherence | null;
}

/** Monday to Sunday. */
export interface InsightsWeek {
  start: string;
  /** Finished days inside the range: 7 except at its ends. */
  daysInRange: number;
  loggedDays: number;
  avgIntakeKcal: number | null;
  /** Over the logged days. */
  avgTargetKcal: number | null;
  avgExpenditureKcal: number | null;
  /** Since the day before the week began. */
  trendChangeKg: number | null;
}

export interface InsightsData {
  range: Range;
  /** Oldest first, one a day, up to today. */
  days: InsightsDay[];
  /** Newest first. */
  weeks: InsightsWeek[];
  /** Over the logged days, as the target is. */
  avgIntake: Macros | null;
  avgTarget: Macros | null;
  avgExpenditureKcal: number | null;
  trendChangeKg: number | null;
  /** Neither a weigh-in nor food in the range. */
  isEmpty: boolean;
}

const present = <T>(values: readonly (T | null)[]): T[] => values.filter((v): v is T => v !== null);

const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((a, b) => a + b) / values.length;

function meanMacros(all: readonly Macros[]): Macros | null {
  if (all.length === 0) return null;
  const of = (key: keyof Macros) => mean(all.map((m) => m[key]))!;
  return { kcal: of('kcal'), protein_g: of('protein_g'), carb_g: of('carb_g'), fat_g: of('fat_g') };
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The target on each day, asked oldest day first: the latest row by then for
 * its weekday or for every day. Goes through the rows once.
 */
function targetsByDay(targets: readonly TargetRow[]): (day: number, date: string) => Macros | null {
  const rows = [...targets].sort(
    (a, b) =>
      compare(a.effective_date, b.effective_date) ||
      compare(a.generated_at, b.generated_at) ||
      compare(a.id, b.id),
  );
  /** By weekday, 1 to 7. */
  const current: (Macros | null)[] = Array<Macros | null>(8).fill(null);
  let next = 0;
  return (day, date) => {
    for (; next < rows.length && rows[next]!.effective_date <= date; next++) {
      const { weekday, kcal, protein_g, carb_g, fat_g } = rows[next]!;
      const macros = { kcal, protein_g, carb_g, fat_g };
      if (weekday === null) current.fill(macros);
      else current[weekday] = macros;
    }
    return current[weekdayOf(day)]!;
  };
}

function weeksOf(days: readonly InsightsDay[], today: string): InsightsWeek[] {
  const weeks: InsightsWeek[] = [];
  let from = 0;
  while (from < days.length) {
    const first = toDay(days[from]!.date);
    const monday = first - (weekdayOf(first) - 1);
    const week = days.slice(from, from + monday + 7 - first);
    const logged = week.filter((d) => d.intake !== null);
    const engine = present(week.map((d) => d.engine));
    // Without the day before, the change is within the week, which takes two days.
    const before = days[from - 1]?.engine ?? null;
    const start = before ?? (engine.length < 2 ? null : engine[0]!);
    weeks.push({
      start: fromDay(monday),
      daysInRange: week.filter((d) => d.date !== today).length,
      loggedDays: logged.length,
      avgIntakeKcal: mean(logged.map((d) => d.intake!.kcal)),
      avgTargetKcal: mean(present(logged.map((d) => d.target)).map((t) => t.kcal)),
      avgExpenditureKcal: mean(engine.map((e) => e.expenditureKcal)),
      trendChangeKg: start === null || engine.length === 0 ? null : engine.at(-1)!.trendKg - start.trendKg,
    });
    from += week.length;
  }
  return weeks.reverse();
}

export function build(a: {
  range: Range;
  today: string;
  /** Oldest first. */
  days: readonly ReplayDay[];
  /** By date; a day with nothing logged isn't in it. */
  intake: Readonly<Record<string, Macros>>;
  /** In any order. */
  targets: readonly TargetRow[];
}): InsightsData {
  const dates = Object.keys(a.intake);
  if (a.days.length > 0) dates.push(a.days[0]!.date);

  const days: InsightsDay[] = [];
  if (dates.length > 0) {
    const today = toDay(a.today);
    const earliest = toDay(dates.reduce((x, y) => (x <= y ? x : y)));
    const length = RANGE_DAYS[a.range];
    // All goes back 30 days at least, so a new person's chart isn't one point.
    const start = length === null ? Math.min(earliest, today - 29) : today - (length - 1);
    const engineOn = new Map(a.days.map((d) => [d.date, d]));
    const targetOn = targetsByDay(a.targets);
    for (let day = start; day <= today; day++) {
      const date = fromDay(day);
      const intake = day === today ? null : (a.intake[date] ?? null);
      const target = targetOn(day, date);
      days.push({
        date,
        engine: engineOn.get(date) ?? null,
        intake,
        target,
        adherence: intake && target && target.kcal > 0 ? adherenceOf(intake.kcal, target.kcal) : null,
      });
    }
  }

  const logged = days.filter((d) => d.intake !== null);
  const engine = present(days.map((d) => d.engine));
  return {
    range: a.range,
    days,
    weeks: weeksOf(days, a.today),
    avgIntake: meanMacros(present(logged.map((d) => d.intake))),
    avgTarget: meanMacros(present(logged.map((d) => d.target))),
    avgExpenditureKcal: mean(engine.map((e) => e.expenditureKcal)),
    trendChangeKg: engine.length < 2 ? null : engine.at(-1)!.trendKg - engine[0]!.trendKg,
    isEmpty: engine.length === 0 && logged.length === 0,
  };
}
