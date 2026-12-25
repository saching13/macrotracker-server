import { type Amount, body, parseAmount, units } from '@macrotracker/shared';
import { useCallback } from 'react';
import { useProfile } from '../data/hooks';
import { decimalSeparator } from '../ui/energy';
import { fieldText } from '../ui/format';

/*
 * Measurements in the units the account chose: cm and kg, or inches and
 * pounds. They're stored in cm, % and kg; only what's shown and typed is ever
 * in anything else.
 */

export interface MetricUnit {
  /** "cm", "in", "kg", "lb", "%"; nothing for a ratio. */
  unit: string;
  /** "84.0 cm", "18.5%", "0.46". */
  format: (stored: number) => string;
  /** With its sign: "+0.5 cm", "−0.5 cm", "0.0 cm". */
  change: (stored: number) => string;
  /** What a field starts with: closer to what's stored than `format`. */
  field: (stored: number) => string;
  /** What someone typed in this unit, as stored, or why it can't be read. */
  parse: (text: string) => Amount;
  /** "Waist must be between 5 and 250 cm." */
  rangeText: string;
}

/** `unitMass` is the profile's `unit_mass`, which lengths follow too; `locale` is the phone's own when left out. */
export function metricIn(metric: body.Metric, unitMass: string, locale?: string): MetricUnit {
  const { kind, label } = metric;
  const digits = kind === 'ratio' ? 2 : 1;
  const fixed = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  const short = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const separator = decimalSeparator(locale);
  const unit =
    kind === 'circumference'
      ? units.lengthLabel(unitMass)
      : kind === 'mass'
        ? units.massLabel(unitMass)
        : kind === 'percent'
          ? '%'
          : '';
  const show = (v: number) =>
    kind === 'circumference'
      ? units.cmToDisplayLength(v, unitMass)
      : kind === 'mass'
        ? units.kgToDisplay(v, unitMass)
        : v;
  const store = (v: number) =>
    kind === 'circumference'
      ? units.displayLengthToCm(v, unitMass)
      : kind === 'mass'
        ? units.displayToKg(v, unitMass)
        : v;
  const withUnit = (number: string) => (unit === '' || unit === '%' ? number + unit : `${number} ${unit}`);
  const { min, max } = body.METRIC_RANGE[kind];
  // Rounded inward, so that the ends said are allowed.
  const least = short.format(Math.ceil(show(min) * 10) / 10);
  const most = short.format(Math.floor(show(max) * 10) / 10);
  return {
    unit,
    format: (v) => withUnit(fixed.format(show(v))),
    change(v) {
      const size = fixed.format(show(Math.abs(v)));
      const sign = size === fixed.format(0) ? '' : v < 0 ? '−' : '+';
      return withUnit(sign + size);
    },
    field: (v) => fieldText(show(v)),
    parse(text) {
      const typed = parseAmount(text, separator);
      return typed.ok ? { ok: true, value: store(typed.value) } : typed;
    },
    rangeText: `${label} must be between ${least} and ${withUnit(most)}.`,
  };
}

/** Each metric in the account's units; cm and kg until it has a profile. */
export function useMetricUnits(): (metric: body.Metric) => MetricUnit {
  const unitMass = useProfile()?.unit_mass ?? 'kg';
  return useCallback((metric: body.Metric) => metricIn(metric, unitMass), [unitMass]);
}
