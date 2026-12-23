/**
 * Reading typed and printed amounts. Port of `parseAmount` in the app's
 * `lib/core/foods/serving_units.dart`, but it says why it refuses, and reads
 * grouped digits.
 */

const VULGAR: ReadonlyMap<string, number> = new Map([
  ['¼', 0.25],
  ['½', 0.5],
  ['¾', 0.75],
  ['⅓', 1 / 3],
  ['⅔', 2 / 3],
  ['⅛', 0.125],
  ['⅜', 0.375],
  ['⅝', 0.625],
  ['⅞', 0.875],
]);
const VULGAR_CLASS = `[${[...VULGAR.keys()].join('')}]`;

const SLASHED = '(?:\\d+\\s+)?\\d+\\s*[/⁄]\\s*\\d+';
const DECIMAL = '\\d+(?:[.,]\\d+)*';
/** A regular expression source for a number inside a longer text, fractions included. */
export const NUMBER_IN_TEXT = `(?:${SLASHED}|(?:${DECIMAL}\\s*)?${VULGAR_CLASS}|${DECIMAL})`;

type Separator = '.' | ',';
type Read = number | 'not a number' | 'ambiguous' | 'divided by 0';

/** "12.5", "12,5", ".5", "1,234.5", "1.234,5". */
function readDecimal(t: string, separator?: Separator): Read {
  if (/^(\d+\.?\d*|\.\d+)$/.test(t)) return Number(t);
  if (/^\d{1,3}((,\d{3})+\.\d*|(,\d{3}){2,})$/.test(t)) return Number(t.replaceAll(',', ''));
  if (/^\d{1,3}((\.\d{3})+,\d*|(\.\d{3}){2,})$/.test(t)) {
    return Number(t.replaceAll('.', '').replace(',', '.'));
  }
  if (!/^(\d+,\d*|,\d+)$/.test(t)) return 'not a number';
  // One comma before exactly three digits: 1,234 is a thousand or a decimal.
  if (/^[1-9]\d{0,2},\d{3}$/.test(t) && separator !== ',') {
    return separator === '.' ? Number(t.replace(',', '')) : 'ambiguous';
  }
  return Number(t.replace(',', '.'));
}

function readNumber(text: string, separator?: Separator): Read {
  const t = text.trim().replaceAll('⁄', '/');
  const vulgar = VULGAR.get(t.slice(-1));
  if (vulgar !== undefined) {
    const head = t.slice(0, -1).trim();
    const whole = head === '' ? 0 : readDecimal(head, separator);
    return typeof whole === 'number' ? whole + vulgar : whole;
  }
  const slashed = /^(?:([\d.,]+)\s+)?([\d.,]+)\s*\/\s*([\d.,]+)$/.exec(t);
  if (!slashed) return readDecimal(t, separator);
  const parts = [slashed[1] ?? '0', slashed[2]!, slashed[3]!].map((p) => readDecimal(p, separator));
  const bad = parts.find((p) => typeof p !== 'number');
  if (bad !== undefined) return bad;
  const [whole, top, bottom] = parts as [number, number, number];
  return bottom === 0 ? 'divided by 0' : whole + top / bottom;
}

/** The number a printed text holds ("1 1/2", "12,5"), or null when it's none or could be two. */
export function readPrintedNumber(text: string): number | null {
  const n = readNumber(text);
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

export type Amount = { ok: true; value: number } | { ok: false; reason: string };

const refuse = (reason: string): Amount => ({ ok: false, reason });

/**
 * A typed amount: "0.5", "12,5", "1/2", "1 1/2", "½", "1½", "1,234.5". Anything
 * else, and 0 or less, is refused with a sentence to show. `separator` is the
 * phone's decimal separator; without it "1,234" is refused, since reading it
 * wrong would be out by a thousand times.
 */
export function parseAmount(text: string, separator?: Separator): Amount {
  const t = text.trim();
  if (t === '') return refuse('Enter an amount.');
  const negative = /^[-−–]/.test(t);
  const n = readNumber(negative ? t.slice(1) : t, separator);
  if (n === 'ambiguous') {
    return /^\d+,\d+$/.test(t)
      ? refuse(`${t} could be ${t.replace(',', '')} or ${t.replace(',', '.')}. Enter it without the comma.`)
      : refuse('Enter the amount without a comma.');
  }
  if (n === 'divided by 0') return refuse("A fraction can't have 0 at the bottom.");
  if (typeof n !== 'number' || !Number.isFinite(n)) return refuse('Enter a number, like 1.5 or 1/2.');
  if (negative || n <= 0) return refuse('The amount must be more than 0.');
  return { ok: true, value: n };
}
