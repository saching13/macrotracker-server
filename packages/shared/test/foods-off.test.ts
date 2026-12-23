import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  barcodeForms,
  interleaveOffSearches,
  offBarcodeRequest,
  offFailure,
  offFallbackSearchRequests,
  offFoundSoFar,
  offSearchRequest,
  offSearchWait,
  parseOffProduct,
  parseOffSearch,
  type OffFood,
} from '../src/foods/index.js';
import { syncRowSchemas } from '../src/sync/rows.js';

const read = (file: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../fixtures/foods/${file}`, import.meta.url), 'utf8'));
const inputs = read('inputs.json') as {
  products: { case: string; answer: unknown }[];
  off_searches: { case: string; limit: number; answer: unknown }[];
};
/** The Flutter app's own answers (scripts/gen-food-fixtures.sh). */
const rules = read('rules.json') as {
  products: { case: string; food?: OffFood; error?: string }[];
  off_searches: { case: string; found: OffFood[] }[];
  off_requests: { q: string; regions: string[]; search: string; fallback: string[] }[];
  barcodes: { code: string; url: string }[];
};

const macros = {
  'energy-kcal_100g': 100,
  proteins_100g: 5,
  carbohydrates_100g: 10,
  fat_100g: 2,
};
const product = (nutriments: object, extra: object = {}) => ({
  code: '42',
  status: 'success',
  product: { product_name: 'Food', nutriments: { ...macros, ...nutriments }, ...extra },
});
const parsed = (json: unknown) => {
  const r = parseOffProduct(json);
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
};

describe('requests', () => {
  it.each(rules.off_requests)('search "$q" in $regions', ({ q, regions, search, fallback }) => {
    expect(offSearchRequest(q, regions).url).toBe(search);
    expect(offFallbackSearchRequests(q, regions).map((r) => r.url)).toEqual(fallback);
  });

  it.each(rules.barcodes)('barcode $code', ({ code, url }) => {
    expect(offBarcodeRequest(code).url).toBe(url);
  });

  it("say only the app's name", () => {
    const headers = { 'User-Agent': 'MacroTracker/1.0' };
    expect(offSearchRequest('x', []).headers).toEqual(headers);
    expect(offBarcodeRequest('1').headers).toEqual(headers);
  });

  it('survive half an emoji, and a region that is not a country code', () => {
    expect(offSearchRequest('milk \ud83c', []).url).toContain('q=milk+%EF%BF%BD&');
    expect(offFallbackSearchRequests('x', ['evil.example/']).map((r) => new URL(r.url).host)).toEqual([
      'world.openfoodfacts.org',
    ]);
  });
});

describe('products', () => {
  // Refused by the Flutter app as "not found", or not read at all.
  const incomplete: Record<string, string[]> = {
    'only calories': ['protein', 'carbs', 'fat'],
    'no calories': ['calories'],
    'no nutrition': ['calories', 'protein', 'carbs', 'fat'],
    'empty nutrition': ['calories', 'protein', 'carbs', 'fat'],
    'no carbs': ['carbs'],
    "text that isn't a number": ['protein', 'fat'],
  };
  const differentServings: Record<string, OffFood['servings']> = {
    'half a cup': [{ label: 'cup', base_amount: 240 }],
    "unit isn't text": [{ label: 'slice', base_amount: 12.5 }],
  };

  it('covers enough', () => expect(rules.products.length).toBeGreaterThanOrEqual(30));

  it.each(rules.products)('$case', ({ case: name, food, error }) => {
    const { answer } = inputs.products.find((p) => p.case === name)!;
    const r = parseOffProduct(answer, '123');
    const servings = differentServings[name];
    if (incomplete[name]) {
      expect(error).toBe('not_found');
      expect(r).toEqual({ ok: false, reason: 'incomplete', missing: incomplete[name] });
    } else if (servings) {
      expect(r).toMatchObject({ ok: true, food: { servings } });
    } else if (error) {
      expect(r).toEqual({ ok: false, reason: error === 'failed' ? 'unreadable' : 'not_found', missing: [] });
    } else {
      expect(r).toMatchObject({ ok: true, food });
    }
  });

  it('use the barcode in the answer when none is given', () => {
    expect(parsed(product({})).food.barcode).toBe('42');
  });

  it('read decimal commas', () => {
    expect(parsed(product({ proteins_100g: '12,5' })).food.protein_g).toBe(12.5);
  });

  it('take impossible numbers as missing', () => {
    expect(parseOffProduct(product({ fat_100g: -1, proteins_100g: 'NaN' }))).toEqual({
      ok: false,
      reason: 'incomplete',
      missing: ['protein', 'fat'],
    });
    expect(parsed(product({ fiber_100g: -2 })).food.fiber_g).toBeNull();
  });

  it('fit in a synced row, however long the text', () => {
    const { food } = parsed(
      product(
        {},
        {
          product_name: `${'a'.repeat(299)}🍎`,
          brands: 'b'.repeat(500),
          serving_size: `1 ${'c'.repeat(500)}`,
          serving_quantity: 10,
        },
      ),
    );
    const { servings, ...row } = food;
    expect(food.name).toBe('a'.repeat(299));
    const saved = { ...row, id: 'x', source: 'off', is_favorite: 0 };
    expect(syncRowSchemas.foods.safeParse(saved).error).toBeUndefined();
    const serving = { id: 's', food_id: 'x', sort_order: 0, ...servings[0] };
    expect(syncRowSchemas.food_servings.safeParse(serving).error).toBeUndefined();
  });
});

describe('minerals and vitamins', () => {
  it('come in the units of the label, from grams', () => {
    const { nutrients } = parsed(
      product({
        calcium_100g: 0.108,
        iron_100g: '0.0033',
        selenium_100g: 0.000018,
        'vitamin-a_100g': 0.0008,
        'vitamin-d_100g': 0.0000025,
        'vitamin-b1_100g': 0.0011,
        'vitamin-b2_100g': 0.0014,
        'vitamin-pp_100g': 0.016,
        'vitamin-b9_100g': 0.0002,
        'vitamin-b12_100g': 2.5e-6,
        'pantothenic-acid_100g': 0.006,
      }),
    );
    expect(nutrients).toEqual({
      calcium: 108,
      iron: 3.3,
      selenium: 18,
      vitamin_a: 800,
      vitamin_d: 2.5,
      thiamin: 1.1,
      riboflavin: 1.4,
      niacin: 16,
      folate: 200,
      vitamin_b12: 2.5,
      pantothenic_acid: 6,
    });
  });

  it('keep a listed 0, and leave out what is not given or cannot be', () => {
    const { nutrients } = parsed(
      product({ iron_100g: 0, calcium_100g: 120, zinc_100g: -1, copper_100g: '', magnesium_100g: null }),
    );
    expect(nutrients).toEqual({ iron: 0 });
  });
});

describe('searches', () => {
  it.each(rules.off_searches)('$case', ({ case: name, found }) => {
    const s = inputs.off_searches.find((x) => x.case === name)!;
    expect(parseOffSearch(s.answer, s.limit)?.map((r) => r.food)).toEqual(found);
  });

  it('read the country sites, which list products', () => {
    const answer = { products: [{ code: '1', ...product({}).product }] };
    expect(parseOffSearch(answer)?.map((r) => r.food.barcode)).toEqual(['1']);
  });

  it('are null when the answer makes no sense', () => {
    expect(parseOffSearch({ error: 'x' })).toBeNull();
    expect(parseOffSearch(null)).toBeNull();
  });

  it('keep a product that is really called Product', () => {
    const answer = { hits: [{ code: '1', ...product({}, { product_name: 'Product 19' }).product }] };
    expect(parseOffSearch(answer)).toHaveLength(1);
  });

  it('take turns between countries, each product once', () => {
    const list = (...codes: string[]) =>
      parseOffSearch({ hits: codes.map((code) => ({ code, ...product({}).product })) })!;
    const both = [list('1', '2', '9'), list('3', '9')];
    expect(interleaveOffSearches(both).map((r) => r.food.barcode)).toEqual(['1', '3', '2', '9']);
    expect(interleaveOffSearches(both, 2)).toHaveLength(2);
    expect(interleaveOffSearches([])).toEqual([]);
  });

  it('are limited to 10 a minute', () => {
    const ten = Array.from({ length: 10 }, (_, i) => i * 1000);
    expect(offSearchWait(ten.slice(1), 10_000)).toBe(0);
    expect(offSearchWait(ten, 10_000)).toBe(50_000);
    expect(offSearchWait(ten, 60_000)).toBe(0);
  });
});

describe('offFailure', () => {
  it.each([
    [{ network: true }, 'offline'],
    [{ status: 429 }, 'busy'],
    [{ aborted: true }, 'slow'],
    // Giving up on a request often looks like a network error too.
    [{ aborted: true, network: true }, 'slow'],
    [{ status: 504 }, 'slow'],
    [{ status: 503 }, 'unavailable'],
    [{ status: 500 }, 'unavailable'],
    // It answered, so the phone is online.
    [{ status: 200, network: true }, 'unavailable'],
    [{ status: 200 }, 'unavailable'],
    [{}, 'unavailable'],
  ] as const)('%o is %s', (e, failure) => {
    expect(offFailure(e)).toBe(failure);
  });
});

it('finds a barcode with and without its leading 0', () => {
  expect(barcodeForms('012345678905')).toEqual(['012345678905', '0012345678905']);
  expect(barcodeForms('0012345678905')).toEqual(['0012345678905', '012345678905']);
  expect(barcodeForms('3017620422003')).toEqual(['3017620422003']);
  expect(barcodeForms('96385074')).toEqual(['96385074']);
});

describe('an incomplete label', () => {
  const partly = {
    code: '42',
    product: {
      product_name: 'Oat Bar',
      brands: 'Mill',
      serving_size: '1 bar (40 g)',
      serving_quantity: 40,
      nutriments: { proteins_100g: 9, carbohydrates_100g: 60, fiber_100g: 8, calcium_100g: 0.1 },
    },
  };

  it('gives what it does say, and leaves out what it doesn’t', () => {
    expect(parseOffProduct(partly, '42')).toMatchObject({ ok: false, missing: ['calories', 'fat'] });
    const found = offFoundSoFar(partly, '42')!;
    expect(found).toMatchObject({
      name: 'Oat Bar',
      brand: 'Mill',
      barcode: '42',
      serving_qty: 100,
      protein_g: 9,
      carb_g: 60,
      fiber_g: 8,
      servings: [{ label: 'bar', base_amount: 40 }],
      nutrients: { calcium: 100 },
    });
    expect(found).not.toHaveProperty('kcal_per_serving');
    expect(found).not.toHaveProperty('fat_g');
  });

  it('doesn’t invent a name', () => {
    expect(offFoundSoFar({ product: { nutriments: {} } }, '42')).not.toHaveProperty('name');
  });

  it('is nothing when there’s no product', () => {
    expect(offFoundSoFar({ status: 'failure' }, '42')).toBeNull();
    expect(offFoundSoFar('no', '42')).toBeNull();
  });
});
