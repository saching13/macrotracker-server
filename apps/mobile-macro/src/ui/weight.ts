import { type Amount, parseAmount, units } from '@macrotracker/shared';
import { useMemo } from 'react';
import { useProfile } from '../data/hooks';
import { decimalSeparator } from './energy';

/*
 * Body weight in the unit the account chose. It's stored in kg everywhere;
 * only what's shown and typed is ever in lb.
 */

export interface WeightUnit {
  unit: 'kg' | 'lb';
  /** "80.0 kg". */
  format: (kg: number) => string;
  /** The same without the unit: "80.0". */
  number: (kg: number) => string;
  /** With its sign: "+0.4 kg", "−0.4 kg", "0.0 kg". */
  change: (kg: number) => string;
  /** "0.25 kg a week". */
  perWeek: (kg: number) => string;
  /**
   * What someone typed in this unit, as kg, or why it can't be read. Reading
   * back a formatted number can be off by the rounding, so a form keeps the
   * stored kg of a field nobody changed.
   */
  parse: (text: string) => Amount;
}

/** `unit` is the profile's `unit_mass`; `locale` is the phone's own when left out. */
export function weightIn(unit: string, locale?: string): WeightUnit {
  const label = units.massLabel(unit);
  const one = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const two = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const separator = decimalSeparator(locale);
  const number = (kg: number) => one.format(units.kgToDisplay(kg, unit));
  return {
    unit: label,
    number,
    format: (kg) => `${number(kg)} ${label}`,
    change(kg) {
      const size = number(Math.abs(kg));
      const sign = size === number(0) ? '' : kg < 0 ? '−' : '+';
      return `${sign}${size} ${label}`;
    },
    perWeek: (kg) => `${two.format(units.kgToDisplay(kg, unit))} ${label} a week`,
    parse(text) {
      const typed = parseAmount(text, separator);
      return typed.ok ? { ok: true, value: units.displayToKg(typed.value, unit) } : typed;
    },
  };
}

/** Weights in the account's unit; kg until it has a profile. */
export function useWeightUnit(): WeightUnit {
  const unit = useProfile()?.unit_mass ?? 'kg';
  return useMemo(() => weightIn(unit), [unit]);
}
