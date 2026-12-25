import type { CompareDays } from '@macrotracker/mobile-photos';
import { body, type engine, units } from '@macrotracker/shared';
import { fullDate } from '../ui/format';
import type { WeightUnit } from '../ui/weight';

/*
 * What changed in the body between two days: the weight trend, not single
 * weigh-ins, and measurements. A value can be from before its day, so every
 * text says which day it's from.
 */

export type Series = readonly body.MetricPoint[];

export const trendSeries = (replay: engine.EngineReplay | null): Series =>
  (replay?.days ?? []).map((d) => ({ date: d.date, value: d.trendKg, id: null }));

export interface Span {
  before: body.MetricPoint | null;
  after: body.MetricPoint | null;
}

/** The latest values by each day; with none by the first, the first one after it. */
export function spanOf(series: Series, days: CompareDays): Span {
  return {
    before:
      body.pointOnOrBefore(series, days.before) ??
      series.find((p) => p.date > days.before && p.date <= days.after) ??
      null,
    after: body.pointOnOrBefore(series, days.after),
  };
}

export interface Shown {
  /** "84.5 cm". */
  format: (value: number) => string;
  /** With its sign: "−1.5 cm". */
  change: (delta: number) => string;
}

/** Values of a kind of measurement in the person's units. */
export function shownAs(kind: body.MetricKind, w: WeightUnit, locale?: string): Shown {
  if (kind === 'mass') return w;
  const decimals = kind === 'ratio' ? 2 : 1;
  const digits = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const length = kind === 'circumference';
  const unit = length ? ` ${units.lengthLabel(w.unit)}` : kind === 'percent' ? '%' : '';
  const number = (v: number) => digits.format(length ? units.cmToDisplayLength(v, w.unit) : v);
  return {
    format: (v) => number(v) + unit,
    change(delta) {
      const size = number(Math.abs(delta));
      const sign = size === number(0) ? '' : delta < 0 ? '−' : '+';
      return sign + size + unit;
    },
  };
}

/** One row of Changes: the difference, and what it's between. */
export function changeText(
  { before, after }: Span,
  shown: Shown,
  day: (date: string) => string,
): { value?: string; subtitle: string } {
  if (!before || !after) return { subtitle: 'No values yet' };
  const at = (p: body.MetricPoint) => `${shown.format(p.value)} (${day(p.date)})`;
  if (before.date === after.date) return { subtitle: `Nothing newer than ${at(after)}` };
  return {
    value: shown.change(after.value - before.value),
    subtitle: `From ${at(before)} to ${at(after)}`,
  };
}

/**
 * A line for a shared picture: "Waist −1.5 cm", with the values' own days when
 * they aren't the photos'. Null without a value by both days, or a newer one.
 */
export function pictureLine(name: string, series: Series, shown: Shown, days: CompareDays): string | null {
  const before = body.pointOnOrBefore(series, days.before);
  const after = body.pointOnOrBefore(series, days.after);
  if (!before || !after || before.date === after.date) return null;
  const same = before.date === days.before && after.date === days.after;
  return `${name} ${shown.change(after.value - before.value)}${
    same ? '' : ` (${fullDate(before.date)} to ${fullDate(after.date)})`
  }`;
}
