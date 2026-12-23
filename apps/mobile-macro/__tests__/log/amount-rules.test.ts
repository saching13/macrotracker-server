import { parseAmount } from '@macrotracker/shared';
import type { Food, FoodInput, RecipeDetail } from '../../src/data/types';
import { pressKey } from '../../src/log/keypad';
import { foodFacts, labelRows, nutrientRows, recipeFacts } from '../../src/log/nutrition';

jest.mock('../../src/data/hooks', () => ({}));

describe('the keypad', () => {
  const type = (keys: string, from = '200') => {
    let text = from;
    [...keys].forEach((k, i) => (text = pressKey(text, k === '<' ? 'delete' : k, i === 0)));
    return text;
  };
  it.each([
    ['15', '15'],
    ['1.5', '1.5'],
    ['.5', '0.5'],
    ['1..5', '1.5'],
    ['05', '5'],
    ['½', '½'],
    ['1½', '1½'],
    ['1.5½', '1½'],
    ['0½', '½'],
    ['½⅓', '⅓'],
    ['1½<', '1'],
    ['½2', '2'],
    ['<', ''],
    ['12<', '1'],
  ])('%s gives %s', (keys, text) => expect(type(keys)).toBe(text));

  it('makes nothing that can’t be read back', () => {
    for (const keys of ['1½', '¾', '1.5', '0.25', '12¼']) {
      expect(parseAmount(type(keys), '.')).toMatchObject({ ok: true });
    }
  });
});

const yogurt: FoodInput = {
  name: 'Greek Yogurt',
  serving_qty: 100,
  serving_unit: 'g',
  kcal_per_serving: 73,
  protein_g: 9.95,
  carb_g: 3.94,
  fat_g: 1.92,
  saturated_fat_g: 1.23,
  sodium_mg: 34,
  trans_fat_g: null,
  nutrients: { calcium: 115, selenium: 9.7, copper: 0.017, vitamin_b12: 0.52 },
};

describe('a food’s numbers', () => {
  it('are for the amount, beside the daily values, and only what the source lists', () => {
    const facts = foodFacts(yogurt, 200);
    expect(labelRows(facts).map((r) => [r.name, r.amount, r.daily])).toEqual([
      ['Total Fat', '3.8 g', 5],
      ['Saturated Fat', '2.5 g', 12],
      ['Sodium', '68 mg', 3],
      ['Total Carbs', '7.9 g', 3],
      ['Protein', '19.9 g', 40],
    ]);
    expect(nutrientRows(facts, 'mineral').map((r) => [r.name, r.amount, r.daily])).toEqual([
      ['Calcium', '230 mg', 18],
      ['Copper', '0.03 mg', 4],
      ['Selenium', '19 µg', 35],
    ]);
    expect(nutrientRows(facts, 'vitamin').map((r) => r.name)).toEqual(['Vitamin B12']);
  });

  it('a recipe’s add up its ingredients’, and say when some aren’t known', () => {
    const item = (food: Food | null, quantity: number) => ({ id: 'i', food_id: 'f', food, quantity });
    const recipe = {
      servings: 2,
      total_kcal: 500,
      total_protein_g: 20,
      total_carb_g: 30,
      total_fat_g: 10,
      items: [item(yogurt as Food, 200), item(yogurt as Food, 100)],
    } as RecipeDetail;
    const one = recipeFacts(recipe, 1);
    expect(one.partial).toBe(false);
    expect(one.facts.kcal).toBe(250); // the recipe's own totals
    expect(one.facts.sodium_mg).toBeCloseTo(51);
    expect(one.facts.nutrients.calcium).toBeCloseTo(172.5);
    const unknown = recipeFacts({ ...recipe, items: [...recipe.items, item(null, 50)] }, 1);
    expect(unknown).toMatchObject({ partial: true });
  });
});
