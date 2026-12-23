import { type Amount, parseAmount, units } from '@macrotracker/shared';
import { useMemo } from 'react';
import { useProfile } from '../data/hooks';

/*
 * Energy in the unit the account chose. It's stored in kcal everywhere; only
 * what's shown and typed is ever in kJ.
 */

export interface Energy {
  /** The unit's name, to show after `format`: "kcal" or "kJ". */
  unit: 'kcal' | 'kJ';
  /** A whole number grouped as the phone does, without the unit: "2,150". */
  format: (kcal: number) => string;
  /**
   * What someone typed in this unit, as kcal, or why it can't be read. 0 is
   * fine here (black coffee). Reading back a formatted number can be off by
   * the rounding, so a form keeps the stored kcal of a field nobody changed.
   */
  parse: (text: string) => Amount;
}

/** The phone's decimal separator, for `parseAmount`. */
export const decimalSeparator = (locale?: string): '.' | ',' =>
  new Intl.NumberFormat(locale).format(1.5).includes(',') ? ',' : '.';

/** `unit` is the profile's `unit_energy`; `locale` is the phone's own when left out. */
export function energyIn(unit: string, locale?: string): Energy {
  const whole = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const separator = decimalSeparator(locale);
  return {
    unit: unit === 'kj' ? 'kJ' : 'kcal',
    // + 0: rounding can give -0, which would show its minus.
    format: (kcal) => whole.format(Math.round(units.kcalToDisplay(kcal, unit)) + 0),
    parse(text) {
      if (/^\s*0+([.,]0*)?\s*$/.test(text)) return { ok: true, value: 0 };
      const typed = parseAmount(text, separator);
      return typed.ok ? { ok: true, value: units.displayToKcal(typed.value, unit) } : typed;
    },
  };
}

/** Energy in the account's unit; kcal until it has a profile. */
export function useEnergy(): Energy {
  const unit = useProfile()?.unit_energy ?? 'kcal';
  return useMemo(() => energyIn(unit), [unit]);
}
