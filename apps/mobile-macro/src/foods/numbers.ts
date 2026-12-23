import { parseAmount } from '@macrotracker/shared';
import { decimalSeparator } from '../ui/energy';

/* Reading the numbers typed in the food and recipe forms. Showing them is ui/format.ts's. */

export { amountText as shown, fieldText } from '../ui/format';

export type Read = { ok: true; value: number } | { ok: false; reason: string };

/** More than any food has of anything: a slip of the finger. */
const MOST = 100_000;

/** A serving's size or an ingredient's amount: more than 0. */
export function readAmount(text: string): Read {
  const r = parseAmount(text, decimalSeparator());
  return r.ok && r.value > MOST ? { ok: false, reason: 'That’s too much. Check the number.' } : r;
}

/** A nutrient: as `readAmount`, but 0 is an answer. Null when blank: not known. */
export function readNutrient(text: string): Read | null {
  const t = text.trim();
  if (t === '') return null;
  if (/^(?=.*0)0*[.,]?0*$/.test(t)) return { ok: true, value: 0 };
  if (/^[-−–]/.test(t)) return { ok: false, reason: 'Enter 0 or more.' };
  return readAmount(t);
}
