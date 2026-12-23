import { decimalSeparator } from '../ui/format';

/* What the amount's keypad does to the text, apart from drawing it. */

export const FRACTIONS = [
  { key: '¼', label: 'One quarter' },
  { key: '⅓', label: 'One third' },
  { key: '½', label: 'One half' },
  { key: '⅔', label: 'Two thirds' },
  { key: '¾', label: 'Three quarters' },
] as const;
const MAX_LENGTH = 9;
const fractionAtEnd = /[¼⅓½⅔¾]$/;

/** `delete`, a digit, the decimal separator or a fraction. `fresh`: the amount is still the one it opened with, and typing replaces it. */
export function pressKey(text: string, key: string, fresh: boolean): string {
  if (key === 'delete') return fresh ? '' : text.slice(0, -1).trimEnd();
  const now = fresh ? '' : text;
  if (FRACTIONS.some((f) => f.key === key)) {
    // After whole ones it's added to them: 1 then ½ is 1½.
    const whole = /^\d+/.exec(now)?.[0] ?? '';
    // A slash means a fraction is being typed with a keyboard: start over.
    return `${now.includes('/') || Number(whole) === 0 ? '' : whole}${key}`;
  }
  if (now.length >= MAX_LENGTH) return now;
  if (key === decimalSeparator) {
    if (/[.,/]/.test(now) || fractionAtEnd.test(now)) return now;
    return `${now || '0'}${key}`;
  }
  // A digit can't follow ½: it starts a new number.
  if (fractionAtEnd.test(now)) return key;
  return now === '0' ? key : now + key;
}
