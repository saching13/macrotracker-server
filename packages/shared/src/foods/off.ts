/**
 * Open Food Facts: what to ask, and how to read the answer. Nothing here sends
 * a request. Port of the app's `lib/core/foods/off_food_lookup_client.dart`.
 *
 * Data © Open Food Facts contributors, under the Open Database License
 * (https://openfoodfacts.org); the app credits them under Licenses.
 */
import type { NutrientKey, Nutrients } from '../nutrients.js';
import { displayToKcal, gramsToMicrograms, gramsToMilligrams } from '../units.js';
import { readPrintedNumber } from './amount.js';
import { FOOD_REGIONS, MAX_FOOD_REGIONS, isCountryCode } from './regions.js';
import { parseLabelServing, parseMetricQuantity, type NamedServing } from './servings.js';

export interface OffRequest {
  url: string;
  headers: Record<string, string>;
}

/** Open Food Facts asks every app to name itself. */
const HEADERS = { 'User-Agent': 'MacroTracker/1.0' };
const PRODUCT_FIELDS =
  'product_name,product_name_en,generic_name,brands,nutriments,serving_quantity,serving_quantity_unit,' +
  'serving_size,quantity,product_quantity,product_quantity_unit';
const SEARCH_FIELDS = `code,${PRODUCT_FIELDS}`;

/** How long to wait for an answer before calling it slow. */
export const OFF_TIMEOUT_MS = 10_000;
/** The country sites are slower, and worth one more try after a pause. */
export const OFF_FALLBACK_TIMEOUT_MS = 15_000;
export const OFF_RETRY_DELAY_MS = 1_200;
/** Shorter searches aren't sent. */
export const OFF_MIN_SEARCH_LENGTH = 3;
/** Open Food Facts' limit for one user. */
export const OFF_SEARCHES_PER_MINUTE = 10;
const RESULTS = 20;

/** Encoded as a form is: spaces become +, and only letters, digits and -_.~ stay as they are. */
const encode = (s: string) =>
  encodeURIComponent(s.replace(/[\ud800-\udfff]/gu, '\ufffd'))
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replaceAll('%20', '+');

function request(address: string, params: Record<string, string>): OffRequest {
  const query = Object.entries(params).map(([k, v]) => `${k}=${encode(v)}`);
  return { url: `${address}?${query.join('&')}`, headers: { ...HEADERS } };
}

/** One request for products sold in any of `regions` (`foodRegions`), or anywhere when it's empty. */
export function offSearchRequest(q: string, regions: readonly string[], limit = RESULTS): OffRequest {
  const tags = regions
    .slice(0, MAX_FOOD_REGIONS)
    .flatMap((code) => FOOD_REGIONS.find((r) => r.code === code)?.tag ?? [])
    .map((tag) => `"${tag}"`);
  // Quotes and colons in the text would break the country filter.
  const text = q.replace(/[":]/g, ' ').trim();
  return request('https://search.openfoodfacts.org/search', {
    q: tags.length === 0 ? text : `${text} countries_tags:(${tags.join(' OR ')})`,
    // Twice as many, since products with incomplete nutrition are left out.
    page_size: String(limit * 2),
    fields: SEARCH_FIELDS,
    langs: 'en',
  });
}

/**
 * The older search, for when `offSearchRequest` fails: one request to each
 * country's site, whose answers go through `interleaveOffSearches`. If only
 * some fail, use the others.
 */
export function offFallbackSearchRequests(
  q: string,
  regions: readonly string[],
  limit = RESULTS,
): OffRequest[] {
  const codes = regions.slice(0, MAX_FOOD_REGIONS).filter(isCountryCode);
  // The sites use ISO codes, except the United Kingdom's.
  const sites = codes.length === 0 ? ['world'] : codes.map((c) => (c === 'gb' ? 'uk' : c));
  return sites.map((site) =>
    request(`https://${site}.openfoodfacts.org/cgi/search.pl`, {
      search_terms: q,
      search_simple: '1',
      action: 'process',
      json: '1',
      page_size: String(limit * 2),
      fields: SEARCH_FIELDS,
    }),
  );
}

export function offBarcodeRequest(code: string): OffRequest {
  return request(`https://world.openfoodfacts.org/api/v3/product/${encodeURIComponent(code)}.json`, {
    fields: PRODUCT_FIELDS,
  });
}

/** Milliseconds until another search is allowed, from the times of earlier ones; 0 is now. */
export function offSearchWait(earlier: readonly number[], now: number): number {
  const recent = earlier.filter((t) => now - t < 60_000).sort((a, b) => b - a);
  const blocking = recent[OFF_SEARCHES_PER_MINUTE - 1];
  return blocking === undefined ? 0 : blocking + 60_000 - now;
}

/** A product per 100 g or 100 ml, with the columns of a `foods` row. */
export interface OffFood {
  name: string;
  brand: string | null;
  barcode: string | null;
  serving_qty: 100;
  serving_unit: 'g' | 'ml';
  kcal_per_serving: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
  fiber_g: number | null;
  saturated_fat_g: number | null;
  trans_fat_g: number | null;
  cholesterol_mg: number | null;
  sodium_mg: number | null;
  sugar_g: number | null;
  /** For `food_servings`: the label's serving, then the whole package. */
  servings: NamedServing[];
}

/** Open Food Facts' names for the minerals and vitamins; the first one given counts. */
const NUTRIENT_FIELDS = {
  calcium: ['mg', 'calcium'],
  iron: ['mg', 'iron'],
  magnesium: ['mg', 'magnesium'],
  phosphorus: ['mg', 'phosphorus'],
  potassium: ['mg', 'potassium'],
  zinc: ['mg', 'zinc'],
  copper: ['mg', 'copper'],
  manganese: ['mg', 'manganese'],
  selenium: ['µg', 'selenium'],
  vitamin_a: ['µg', 'vitamin-a'],
  vitamin_c: ['mg', 'vitamin-c'],
  vitamin_d: ['µg', 'vitamin-d'],
  vitamin_e: ['mg', 'vitamin-e'],
  vitamin_k: ['µg', 'vitamin-k'],
  thiamin: ['mg', 'vitamin-b1'],
  riboflavin: ['mg', 'vitamin-b2'],
  niacin: ['mg', 'vitamin-pp'],
  pantothenic_acid: ['mg', 'pantothenic-acid'],
  vitamin_b6: ['mg', 'vitamin-b6'],
  folate: ['µg', 'vitamin-b9', 'folates'],
  vitamin_b12: ['µg', 'vitamin-b12'],
} as const satisfies Record<NutrientKey, readonly ['mg' | 'µg', ...string[]]>;

export interface OffProduct {
  food: OffFood;
  /** Minerals and vitamins the product lists, per 100 g or 100 ml like the rest. */
  nutrients: Nutrients;
}
export type OffMissing = 'calories' | 'protein' | 'carbs' | 'fat';
export type OffResult =
  | ({ ok: true } & OffProduct)
  | {
      ok: false;
      /** Nobody added the product, its label isn't complete (see `missing`), or the answer isn't one. */
      reason: 'not_found' | 'incomplete' | 'unreadable';
      missing: OffMissing[];
    };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const textOf = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Open Food Facts sometimes sends numbers as text. Less than 0 is a mistake, so it counts as not given. */
function numberOf(v: unknown): number | null {
  let n: number | null = null;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') {
    const t = v.trim();
    n = /^\+?(\d+\.?\d*|\.\d+)e[+-]?\d+$/i.test(t) ? Number(t) : readPrintedNumber(t);
  }
  return n !== null && Number.isFinite(n) && n >= 0 ? n : null;
}

/** Cut to what a synced row may hold, without splitting an emoji; one long name would hold up the whole sync. */
const clip = (s: string, max: number) => s.slice(0, max).replace(/[\ud800-\udbff]$/, '');

function nutrientsOf(n: Json): Nutrients {
  const out: Nutrients = {};
  for (const [key, [unit, ...fields]] of Object.entries(NUTRIENT_FIELDS)) {
    const grams = fields.map((f) => numberOf(n[`${f}_100g`])).find((v) => v !== null);
    // More than 100 g in 100 g: milligrams entered as grams.
    if (grams === undefined || grams === null || grams > 100) continue;
    const value = unit === 'mg' ? gramsToMilligrams(grams) : gramsToMicrograms(grams);
    // 0.0000025 g is 2.4999999999999996 µg without this.
    out[key as NutrientKey] = Number(value.toPrecision(6));
  }
  return out;
}

function servingsOf(product: Json): Pick<OffFood, 'serving_unit' | 'servings'> {
  const servingUnit = textOf(product.serving_quantity_unit).toLowerCase() || null;
  const printed = parseMetricQuantity(textOf(product.quantity));
  const packageUnit = textOf(product.product_quantity_unit).toLowerCase() || printed?.unit;
  // Drinks are per 100 ml, which only the serving's or the package's unit says.
  const unit = servingUnit === 'ml' || packageUnit === 'ml' ? 'ml' : 'g';

  const servings: NamedServing[] = [];
  if (servingUnit === null || servingUnit === unit) {
    const s = parseLabelServing(textOf(product.serving_size), numberOf(product.serving_quantity));
    if (s) servings.push({ ...s, label: clip(s.label, 100) });
  }
  const whole = numberOf(product.product_quantity) ?? printed?.amount;
  if (
    whole &&
    (packageUnit === undefined || packageUnit === unit) &&
    !servings.some((s) => Math.abs(s.base_amount - whole) < 0.5)
  ) {
    servings.push({ label: unit === 'ml' ? 'container' : 'package', base_amount: whole });
  }
  return { serving_unit: unit, servings };
}

/** What a label must have: Open Food Facts' field and our column. */
const REQUIRED = {
  calories: { off: 'energy-kcal', column: 'kcal_per_serving' },
  protein: { off: 'proteins', column: 'protein_g' },
  carbs: { off: 'carbohydrates', column: 'carb_g' },
  fat: { off: 'fat', column: 'fat_g' },
} as const satisfies Record<OffMissing, { off: string; column: keyof OffFood }>;

const nameOf = (product: Json) =>
  [product.product_name, product.product_name_en, product.generic_name].map(textOf).find(Boolean);

function readProduct(product: Json, barcode: string | null): OffResult {
  const n = isObject(product.nutriments) ? product.nutriments : {};
  const per100 = (field: string) => numberOf(n[`${field}_100g`]);
  const kj = per100('energy-kj') ?? per100('energy');
  const kcal = per100('energy-kcal') ?? (kj === null ? null : displayToKcal(kj, 'kj'));
  const protein = per100('proteins');
  const carbs = per100('carbohydrates');
  const fat = per100('fat');
  if (kcal === null || protein === null || carbs === null || fat === null) {
    const given = { calories: kcal, protein, carbs, fat };
    const missing = (Object.keys(given) as OffMissing[]).filter((k) => given[k] === null);
    return { ok: false, reason: 'incomplete', missing };
  }

  const cholesterol = per100('cholesterol');
  const sodium = per100('sodium');
  // Text from the product address, a list from search.
  const brands = Array.isArray(product.brands)
    ? product.brands.map(textOf).join(',')
    : textOf(product.brands);
  return {
    ok: true,
    food: {
      name: clip(nameOf(product) ?? `Product ${barcode ?? ''}`.trim(), 300),
      brand: clip(brands.split(',')[0]!.trim(), 200) || null,
      barcode,
      serving_qty: 100,
      kcal_per_serving: kcal,
      protein_g: protein,
      carb_g: carbs,
      fat_g: fat,
      fiber_g: per100('fiber'),
      saturated_fat_g: per100('saturated-fat'),
      trans_fat_g: per100('trans-fat'),
      cholesterol_mg: cholesterol === null ? null : gramsToMilligrams(cholesterol),
      sodium_mg: sodium === null ? null : gramsToMilligrams(sodium),
      sugar_g: per100('sugars'),
      ...servingsOf(product),
    },
    nutrients: nutrientsOf(n),
  };
}

/**
 * The answer to `offBarcodeRequest`, which also has a JSON body when the status
 * is 404. `barcode` is the one asked for; without it, the answer's own is used.
 */
export function parseOffProduct(json: unknown, barcode?: string): OffResult {
  if (!isObject(json)) return { ok: false, reason: 'unreadable', missing: [] };
  if (json.status === 'failure' || !isObject(json.product)) {
    return { ok: false, reason: 'not_found', missing: [] };
  }
  return readProduct(json.product, barcode ?? (textOf(json.code) || null));
}

export type OffFoundSoFar = Partial<OffFood> & { nutrients?: Nutrients };

/**
 * What a product with an incomplete label does say, to start a new food from:
 * per 100 g or 100 ml, without what's missing. Null when there's no product.
 */
export function offFoundSoFar(json: unknown, barcode?: string): OffFoundSoFar | null {
  if (!isObject(json) || json.status === 'failure' || !isObject(json.product)) return null;
  const given = isObject(json.product.nutriments) ? json.product.nutriments : {};
  // Read it as if the missing ones were 0, then take those out again.
  const first = readProduct(json.product, null);
  const fields = first.ok ? [] : first.missing.map((m) => REQUIRED[m]);
  const nutriments = { ...given, ...Object.fromEntries(fields.map((f) => [`${f.off}_100g`, 0])) };
  const read = readProduct({ ...json.product, nutriments }, barcode ?? null);
  if (!read.ok) return null;
  const food: OffFoundSoFar = { ...read.food, nutrients: read.nutrients };
  for (const f of fields) delete food[f.column];
  if (!nameOf(json.product)) delete food.name;
  return food;
}

/**
 * The answer to a search, either kind: products with a barcode, a name and
 * complete nutrition, best first. Null when it isn't one, which is a failure
 * ("unavailable"), not a search that found nothing.
 */
export function parseOffSearch(json: unknown, limit = RESULTS): OffProduct[] | null {
  const list = isObject(json) ? (json.hits ?? json.products) : null;
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  const found: OffProduct[] = [];
  for (const item of list) {
    if (!isObject(item)) continue;
    const code = textOf(item.code);
    if (code === '' || seen.has(code)) continue;
    seen.add(code);
    const r = nameOf(item) ? readProduct(item, code) : null;
    if (r?.ok) found.push({ food: r.food, nutrients: r.nutrients });
  }
  // All zeros usually means nobody filled it in, so those go last; water and
  // diet drinks still show.
  const empty = ({ food: f }: OffProduct) =>
    f.kcal_per_serving === 0 && f.protein_g === 0 && f.carb_g === 0 && f.fat_g === 0;
  return [...found.filter((p) => !empty(p)), ...found.filter(empty)].slice(0, limit);
}

/** The country sites' answers taken in turns, so each one's best are near the top; each product once. */
export function interleaveOffSearches(lists: readonly OffProduct[][], limit = RESULTS): OffProduct[] {
  const out = new Map<string, OffProduct>();
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      const p = list[i];
      const key = p?.food.barcode ?? p?.food.name;
      if (p && key !== undefined && !out.has(key)) out.set(key, p);
    }
  }
  return [...out.values()].slice(0, limit);
}

export type OffFailure = 'offline' | 'busy' | 'slow' | 'unavailable';

/**
 * Why a request got no usable answer. `aborted`: the app stopped waiting;
 * `network`: the request itself failed. "Offline" only when nothing answered.
 * A barcode's 404 isn't a failure: read it with `parseOffProduct`.
 */
export function offFailure(e: { status?: number; aborted?: boolean; network?: boolean }): OffFailure {
  if (e.status === 429) return 'busy';
  if (e.aborted || e.status === 408 || e.status === 504) return 'slow';
  return e.network && e.status === undefined ? 'offline' : 'unavailable';
}

/**
 * The ways one barcode may be stored: iOS reads a US product's 12 digits as 13
 * with a 0 in front, where Android and Open Food Facts often don't.
 */
export function barcodeForms(code: string): string[] {
  if (code.length === 12) return [code, `0${code}`];
  return code.length === 13 && code.startsWith('0') ? [code, code.slice(1)] : [code];
}
