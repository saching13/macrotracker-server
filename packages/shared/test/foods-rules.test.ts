import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FOOD_REGIONS,
  defaultAmount,
  describeServing,
  foodEmoji,
  foodEmojiOrPlate,
  foodRegionName,
  foodRegions,
  foodRegionsValue,
  formatAmount,
  parseAmount,
  parseLabelServing,
  parseMetricQuantity,
  servingOptions,
} from '../src/foods/index.js';

type Serving = { label: string; base_amount: number };
/** The Flutter app's own answers (scripts/gen-food-fixtures.sh). */
const rules = JSON.parse(
  readFileSync(new URL('../../../fixtures/foods/rules.json', import.meta.url), 'utf8'),
) as {
  regions: { meta: { food_regions?: string; food_region?: string }; regions: string[] }[];
  label_servings: { text: string | null; qty: number | null; serving: Serving | null }[];
  quantities: { text: string; quantity: { amount: number; unit: string } | null }[];
  serving_options: {
    base_unit: string;
    named: Serving[];
    options: (Serving & { named: boolean; text: string; default_amount: number })[];
  }[];
  formatted_amounts: [number, string][];
  amounts: [string, number | null][];
  emoji: [string, string | null][];
};

describe('regions', () => {
  it.each(rules.regions)('$meta', ({ meta, regions }) => {
    expect(foodRegions(meta.food_regions, meta.food_region, 'FR')).toEqual(regions);
  });

  it("start as the phone's own", () => {
    expect(foodRegions(null, undefined, 'IN')).toEqual(['in']);
    expect(foodRegions('', null, 'us')).toEqual(['us']);
    expect(foodRegions(null, null, null)).toEqual([]);
    expect(foodRegions(null, null, '419')).toEqual([]);
  });

  it('take only country codes, since they become part of an address', () => {
    expect(foodRegions('in,evil.example/,us', null, null)).toEqual(['in', 'us']);
  });

  it('are saved as the Flutter app saves them', () => {
    expect(foodRegionsValue(['in', 'us'])).toBe('in,us');
    expect(foodRegionsValue([])).toBe('world');
    expect(foodRegionName('gb')).toBe('United Kingdom');
    expect(foodRegionName('se')).toBe('SE');
    expect(FOOD_REGIONS).toHaveLength(17);
  });
});

describe('servings', () => {
  // The Flutter app takes a fraction's first or last number for the whole of it.
  const servings: Record<string, Serving> = {
    '1/2 cup (120 ml)': { label: 'cup', base_amount: 240 },
    '1 1/2 cups (360 ml)': { label: 'cup', base_amount: 240 },
    '½ cup': { label: 'cup', base_amount: 240 },
    '1½ cups': { label: 'cup', base_amount: 240 },
    '1/4 pizza (150 g)': { label: 'pizza', base_amount: 600 },
    '2/3 cup (55 g)': { label: 'cup', base_amount: 82.5 },
    '1/0 cup': { label: 'cup', base_amount: 100 },
  };
  it.each(rules.label_servings)('"$text" of $qty', ({ text, qty, serving }) => {
    const got = parseLabelServing(text, qty);
    const want = servings[text ?? ''] ?? serving;
    expect(got?.label).toBe(want?.label);
    if (want) expect(got!.base_amount).toBeCloseTo(want.base_amount, 10);
    else expect(got).toBeNull();
  });

  const quantities: Record<string, { amount: number; unit: string } | null> = {
    '1/2 l': { amount: 500, unit: 'ml' },
    '1 1/2 kg': { amount: 1500, unit: 'g' },
    '½ L': { amount: 500, unit: 'ml' },
    '1,234.5 g': { amount: 1234.5, unit: 'g' },
    // 1 g or 1000 g: no package is better than a wrong one.
    '1,000 g': null,
  };
  it.each(rules.quantities)('package "$text"', ({ text, quantity }) => {
    expect(parseMetricQuantity(text)).toEqual(text in quantities ? quantities[text] : quantity);
  });

  it('has only differences that the fixture covers', () => {
    const label = new Set(rules.label_servings.map((s) => s.text));
    const packages = new Set(rules.quantities.map((s) => s.text));
    expect(Object.keys(servings).filter((t) => !label.has(t))).toEqual([]);
    expect(Object.keys(quantities).filter((t) => !packages.has(t))).toEqual([]);
  });

  it.each(rules.serving_options)('options for $base_unit', ({ base_unit, named, options }) => {
    expect(
      servingOptions(base_unit, named).map((o) => ({
        ...o,
        text: describeServing(o, base_unit),
        default_amount: defaultAmount(o, 100),
      })),
    ).toEqual(options);
  });

  it.each(rules.formatted_amounts)('%d is shown as %s', (v, text) => {
    expect(formatAmount(v)).toBe(text);
  });
});

describe('parseAmount', () => {
  it.each(rules.amounts)('"%s" as the Flutter app reads it', (text, value) => {
    const r = parseAmount(text);
    expect(r.ok ? r.value : null).toBe(value);
  });

  it.each([
    ['1/2', 0.5],
    ['1 1/2', 1.5],
    ['½', 0.5],
    ['1⁄2', 0.5],
    ['12,5', 12.5],
    ['0,125', 0.125],
    ['1,2345', 1.2345],
    ['1,234.5', 1234.5],
    ['1.234,5', 1234.5],
    ['1,234,567', 1234567],
    ['1\u00a01/2', 1.5],
  ])('"%s" is %d', (text, value) => {
    expect(parseAmount(text)).toEqual({ ok: true, value });
  });

  it.each([
    ['', 'Enter an amount.'],
    ['  ', 'Enter an amount.'],
    ['0', 'The amount must be more than 0.'],
    ['0,0', 'The amount must be more than 0.'],
    ['0/4', 'The amount must be more than 0.'],
    ['-1', 'The amount must be more than 0.'],
    ['−1/2', 'The amount must be more than 0.'],
    ['1/0', "A fraction can't have 0 at the bottom."],
    ['abc', 'Enter a number, like 1.5 or 1/2.'],
    ['-abc', 'Enter a number, like 1.5 or 1/2.'],
    ['.', 'Enter a number, like 1.5 or 1/2.'],
    [',', 'Enter a number, like 1.5 or 1/2.'],
    ['1e5', 'Enter a number, like 1.5 or 1/2.'],
    ['Infinity', 'Enter a number, like 1.5 or 1/2.'],
    ['12,34.5', 'Enter a number, like 1.5 or 1/2.'],
    ['9'.repeat(400), 'Enter a number, like 1.5 or 1/2.'],
    ['1,234', '1,234 could be 1234 or 1.234. Enter it without the comma.'],
  ])('"%s" is refused', (text, reason) => {
    expect(parseAmount(text)).toEqual({ ok: false, reason });
  });

  it("reads 1,234 when the phone's decimal separator is known", () => {
    expect(parseAmount('1,234', ',')).toEqual({ ok: true, value: 1.234 });
    expect(parseAmount('1,234', '.')).toEqual({ ok: true, value: 1234 });
    expect(parseAmount('12,5', '.')).toEqual({ ok: true, value: 12.5 });
  });
});

describe('foodEmoji', () => {
  // The Flutter app sees "egg" in one and "bar" in the other. Its own pictures here, on purpose.
  const better: Record<string, string> = { Eggplant: '🍆', Barley: '🌾' };
  it.each(rules.emoji)('%s', (name, theirs) => {
    const emoji = better[name] ?? theirs;
    expect(foodEmoji(name)).toBe(emoji);
    expect(foodEmojiOrPlate(name)).toBe(emoji ?? '🍽️');
  });

  it('eggs and bars keep theirs', () => {
    expect(foodEmoji('Eggs, scrambled')).toBe('🥚');
    expect(foodEmoji('Bar, oats and nuts')).toBe('🍫');
    expect(foodEmoji('Eggplant, raw')).toBe('🍆');
    expect(foodEmoji('Pearled barley, cooked')).toBe('🌾');
  });

  it('has only differences that the fixture covers', () => {
    const names = new Set(rules.emoji.map(([name]) => name));
    expect(Object.keys(better).filter((n) => !names.has(n))).toEqual([]);
  });
});
