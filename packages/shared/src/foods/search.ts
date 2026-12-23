/**
 * Forgiving food search: plurals, synonyms (regional and US names), typos, and
 * the order of the results. Port of the app's
 * `lib/core/foods/search_query.dart` and `FoodsDao.watchFoodSearchTerms`; the
 * same foods must come out in the same order (fixtures/foods/search.json).
 */

/**
 * A parsed search. A food must match every term; it matches a term by any of
 * its alternatives. The first alternative is what was typed, found anywhere in
 * the name or brand, so part of a word works. The rest are synonyms, found in
 * the name as whole words (see `synonymPattern`).
 */
export interface SearchQuery {
  terms: string[][];
  /** The search as the user would read it, with any typos corrected. */
  text: string;
}

export interface Searchable {
  name: string;
  brand?: string | null | undefined;
  /** 0/1 as in the synced rows, or a boolean. */
  is_favorite?: number | boolean | null | undefined;
}

/** The most foods a search shows. */
export const FOOD_SEARCH_LIMIT = 50;

/**
 * Everyday and regional names, and the words USDA and Open Food Facts use for
 * them. Keys are without their plural. Keep synonyms specific: a broad one
 * ("cheese" for paneer) floods the results with unrelated foods.
 */
const SYNONYMS: ReadonlyMap<string, readonly string[]> = new Map([
  ['soya', ['soy*']],
  ['chunk', ['textured', 'nugget']],
  ['curd', ['yogurt']],
  ['dahi', ['yogurt']],
  ['yoghurt', ['yogurt']],
  ['aubergine', ['eggplant']],
  ['brinjal', ['eggplant']],
  ['capsicum', ['pepper']],
  ['courgette', ['zucchini']],
  ['coriander', ['cilantro']],
  ['prawn', ['shrimp']],
  ['mince', ['ground']],
  ['minced', ['ground']],
  ['chickpea', ['garbanzo*']],
  ['chana', ['chickpea*', 'garbanzo*']],
  ['maize', ['corn']],
  ['porridge', ['oatmeal', 'oats']],
  ['biscuit', ['cookie', 'cracker']],
  ['crisp', ['chip']],
  ['rocket', ['arugula']],
  ['beetroot', ['beet']],
  ['spring onion', ['scallion']],
  ['lady finger', ['okra']],
  ['bhindi', ['okra']],
  // Fresh, unaged, non-melting cheeses — the closest to paneer.
  [
    'paneer',
    ['cottage cheese', 'cheese, cottage', 'queso fresco', 'cheese, fresh', 'ricotta', 'farmer cheese'],
  ],
  ['ghee', ['butter oil', 'clarified butter']],
  ['atta', ['whole wheat flour', 'whole-wheat']],
  ['jaggery', ['sugar']],
  ['groundnut', ['peanut*']],
  ['mutton', ['lamb']],
  ['semolina', ['farina']],
  ['rava', ['semolina', 'farina']],
  ['sooji', ['semolina', 'farina']],
  ['dal', ['lentil']],
  ['dhal', ['lentil']],
  ['aloo', ['potato']],
  ['gobi', ['cauliflower']],
  ['palak', ['spinach']],
]);

const wordsOf = (input: string) =>
  input
    .toLowerCase()
    .split(/[^a-z0-9%]+/)
    .filter(Boolean);

/** Strips a plural: "chunks" → "chunk", "berries" → "berry", "tomatoes" → "tomato". */
function stem(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('oes')) return word.slice(0, -2);
  if (word.endsWith('ss')) return word;
  return word.endsWith('s') ? word.slice(0, -1) : word;
}

export function searchTerms(q: string): SearchQuery {
  const words = wordsOf(q);
  return {
    terms: words.map((w) => [...new Set([stem(w), ...(SYNONYMS.get(stem(w)) ?? [])])]),
    text: words.join(' '),
  };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A regular expression (used ignoring case) for a synonym: a whole word,
 * plural allowed, so "cheese" finds "Cheese, cottage" but not "Cheeseburger".
 * A `*` at the end makes it the start of a word: "soy*" also finds "Soybeans".
 */
export function synonymPattern(synonym: string): string {
  return synonym.endsWith('*')
    ? `\\b${escapeRegExp(synonym.slice(0, -1))}`
    : `\\b${escapeRegExp(synonym)}(e?s)?\\b`;
}

/**
 * Lower case for A–Z only, as SQLite's LIKE compares. Plain `toLowerCase`
 * would also turn a few other letters (the Kelvin sign) into ASCII ones.
 */
const asciiLower = (s: string) =>
  /^[\x20-\x7e]*$/.test(s) ? s.toLowerCase() : s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

/** In characters, not UTF-16 units, as SQLite counts. */
function textLength(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** By code point, as SQLite orders text; `<` on strings puts emoji before some letters. */
function compareText(a: string, b: string): number {
  for (let i = 0; i < a.length && i < b.length; i++) {
    if (a.charCodeAt(i) === b.charCodeAt(i)) continue;
    // Equal so far, so a split pair can only differ in its second half,
    // where comparing the units themselves is right.
    return a.codePointAt(i)! - b.codePointAt(i)!;
  }
  return a.length - b.length;
}

/**
 * The foods that match `q`, best first: favorites, then those matching more of
 * the typed words themselves rather than synonyms, then shorter (more general)
 * names, then by name. Leave out hidden foods before calling.
 */
export function rankFoods<F extends Searchable>(
  foods: readonly F[],
  q: SearchQuery,
  limit = FOOD_SEARCH_LIMIT,
): F[] {
  if (q.terms.length === 0) return [];
  const terms = q.terms.map(([typed, ...synonyms]) => ({
    typed: typed!,
    synonyms: synonyms.map((s) => new RegExp(synonymPattern(s), 'i')),
  }));
  const found: { food: F; favorite: number; bySynonym: number; length: number }[] = [];
  for (const food of foods) {
    const name = asciiLower(food.name);
    const brand = food.brand ? asciiLower(food.brand) : '';
    let bySynonym = 0;
    const matches = terms.every(({ typed, synonyms }) => {
      if (name.includes(typed) || brand.includes(typed)) return true;
      bySynonym++;
      return synonyms.some((s) => s.test(food.name));
    });
    if (!matches) continue;
    found.push({ food, favorite: Number(food.is_favorite ?? 0), bySynonym, length: textLength(food.name) });
  }
  return found
    .sort(
      (a, b) =>
        b.favorite - a.favorite ||
        a.bySynonym - b.bySynonym ||
        a.length - b.length ||
        compareText(a.food.name, b.food.name),
    )
    .slice(0, limit)
    .map((f) => f.food);
}

/**
 * The words typos are corrected to: every word of three letters or more in the
 * names, and the regional names. Of two words equally close to a typo the
 * earlier wins, so pass the names in the order they're stored.
 */
export function foodVocabulary(names: Iterable<string>): Set<string> {
  const out = new Set([...SYNONYMS.keys()].filter((k) => !k.includes(' ')));
  for (const name of names) {
    for (const word of name.toLowerCase().split(/[^a-z]+/)) if (word.length >= 3) out.add(word);
  }
  return out;
}

/** The search with misspelled words replaced by the closest known ones, or null when there's nothing to correct. */
export function correctSearch(q: string, vocabulary: ReadonlySet<string>): SearchQuery | null {
  const words = wordsOf(q);
  const fixed = words.map((w) =>
    vocabulary.has(w) || vocabulary.has(stem(w)) || SYNONYMS.has(stem(w))
      ? w
      : (closestWord(w, vocabulary) ?? w),
  );
  return fixed.some((w, i) => w !== words[i]) ? searchTerms(fixed.join(' ')) : null;
}

/**
 * The closest word, allowing one edit in words of 4–6 letters and two in longer
 * ones. Shorter words are never corrected: too many others are one edit away.
 * Of equally close words the shorter wins.
 */
export function closestWord(word: string, vocabulary: Iterable<string>): string | null {
  if (word.length < 4) return null;
  const max = word.length >= 7 ? 2 : 1;
  let best: string | null = null;
  let distance = max + 1;
  for (const v of vocabulary) {
    if (Math.abs(v.length - word.length) > max) continue;
    const d = editDistance(word, v, max);
    if (d < distance || (d === distance && best !== null && v.length < best.length)) {
      best = v;
      distance = d;
    }
  }
  return best;
}

/**
 * Letters added, dropped, changed, or swapped with their neighbor ("yogrut",
 * the commonest typo). Gives up, with `cap + 1`, once it must exceed `cap`.
 */
function editDistance(a: string, b: string, cap: number): number {
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(row[j - 1]! + 1, last[j]! + 1, last[j - 1]! + change);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, beforeLast[j - 2]! + 1);
      }
      row.push(v);
      least = Math.min(least, v);
    }
    if (least > cap) return cap + 1;
    beforeLast = last;
    last = row;
  }
  return last[b.length]!;
}

/**
 * A search as the Log Food screen runs it: as typed, and when that finds
 * nothing, once more with typos corrected. `corrected` is the search used
 * instead. The vocabulary takes a while to build, so it's asked for only then;
 * keep it until the foods change.
 */
export function searchFoods<F extends Searchable>(
  foods: readonly F[],
  q: string,
  vocabulary: () => ReadonlySet<string>,
): { foods: F[]; corrected: string | null } {
  const query = searchTerms(q);
  const found = rankFoods(foods, query);
  if (found.length > 0 || query.terms.length === 0) return { foods: found, corrected: null };
  const fixed = correctSearch(q, vocabulary());
  return fixed ? { foods: rankFoods(foods, fixed), corrected: fixed.text } : { foods: [], corrected: null };
}
