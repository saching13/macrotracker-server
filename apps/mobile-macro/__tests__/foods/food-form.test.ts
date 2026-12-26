import { calorieMismatch, checkFood, foodDraft, type FoodDraft } from '../../src/foods/food-form';
import * as energy from '../../src/ui/energy';
import { fieldText, readAmount, readNutrient, shown } from '../../src/foods/numbers';

/** The phone writes 1.5 as "1,5". */
const comma = () => jest.spyOn(energy, 'decimalSeparator').mockReturnValue(',');
afterEach(() => jest.restoreAllMocks());

const typed = (over: Partial<FoodDraft> = {}): FoodDraft => ({
  ...foodDraft({ name: 'Oats' }),
  numbers: { kcal_per_serving: '380', protein_g: '13', carb_g: '60', fat_g: '7' },
  ...over,
});
const reason = (d: FoodDraft) => {
  const r = checkFood(d);
  return r.ok ? null : r.reason;
};

describe('numbers', () => {
  it.each([
    ['', null],
    ['  ', null],
    ['0', 0],
    ['0.0', 0],
    ['0,00', 0],
    ['.0', 0],
    ['1/2', 0.5],
    ['1 1/2', 1.5],
    ['12,5', 12.5],
  ])('a nutrient typed as "%s" is %s', (text, value) => {
    const r = readNutrient(text);
    expect(r?.ok ? r.value : r).toBe(value);
  });

  it.each(['-1', '-0', 'abc', '.', '1/0', '1e9', '9999999'])('a nutrient can’t be "%s"', (text) => {
    expect(readNutrient(text)).toMatchObject({ ok: false });
  });

  it('an amount can’t be 0 or blank', () => {
    expect(readAmount('0').ok).toBe(false);
    expect(readAmount('').ok).toBe(false);
  });

  it('uses the phone’s decimal separator', () => {
    comma();
    expect(shown(12.5)).toBe('12,5');
    expect(fieldText(1.234)).toBe('1,234');
    expect(readNutrient('1,234')).toEqual({ ok: true, value: 1.234 });
  });

  it('what a field starts with reads back close to what’s stored', () => {
    for (const v of [0, 0.00004, 0.012345, 0.5, 1, 4.8, 33.3333, 99.999, 100, 120.5, 1234.567]) {
      const r = readNutrient(fieldText(v));
      expect(r?.ok && Math.abs(r.value - v) <= Math.max(0.005 * v, 1e-9)).toBe(true);
    }
  });
});

describe('checkFood', () => {
  it('blank is not known, and 0 is 0', () => {
    const r = checkFood(
      typed({
        numbers: { ...typed().numbers, fat_g: '0', fiber_g: '', sugar_g: '0', iron: '4,2', zinc: ' ' },
      }),
    );
    expect(r.ok && r.food).toMatchObject({
      fat_g: 0,
      fiber_g: null,
      sugar_g: 0,
      sodium_mg: null,
      nutrients: { iron: 4.2 },
      serving_qty: 100,
      serving_unit: 'g',
      brand: null,
      barcode: null,
    });
  });

  it('says what’s missing, one thing at a time', () => {
    expect(reason(typed({ name: ' ' }))).toBe('Enter a name.');
    expect(reason(typed({ qty: '' }))).toBe('Serving amount: Enter an amount.');
    expect(reason(typed({ qty: '0' }))).toBe('Serving amount: The amount must be more than 0.');
    expect(reason(typed({ unit: 'named' }))).toBe('Enter a name for the serving.');
    expect(reason(typed({ barcode: '123' }))).toBe('A barcode has 8 to 14 digits.');
    expect(reason(typed({ numbers: {} }))).toBe('Enter the calories, or 0.');
    expect(reason(typed({ numbers: { ...typed().numbers, protein_g: '' } }))).toBe(
      'Enter the protein, or 0.',
    );
    expect(reason(typed({ numbers: { ...typed().numbers, iron: '-2' } }))).toBe('Iron: Enter 0 or more.');
  });

  it('checks the named servings, and leaves out empty rows', () => {
    const s = (...all: [string, string][]) =>
      typed({ servings: all.map(([label, amount], i) => ({ key: String(i), label, amount })) });
    expect(reason(s(['', '30']))).toBe('Enter a name for the serving of 30.');
    expect(reason(s(['slice', '']))).toBe('“slice”: Enter an amount.');
    expect(reason(s(['slice', '30'], ['Slice', '40']))).toBe('Two servings are called “Slice”.');
    const r = checkFood(s(['slice', '1/2'], ['', '']));
    expect(r.ok && r.food.servings).toEqual([{ label: 'slice', base_amount: 0.5 }]);
  });

  it('keeps the stored numbers of fields nobody touched', () => {
    const stored = {
      name: 'Bar',
      barcode: 'old code',
      serving_qty: 33.33333333,
      serving_unit: 'G',
      kcal_per_serving: 123.456789,
      protein_g: 1 / 3,
      carb_g: 4.80000019,
      fat_g: 0,
      nutrients: { iron: 0.0123456 },
      servings: [{ label: 'bar', base_amount: 42.123456 }],
    };
    const draft = { ...foodDraft(stored), name: 'Bar 2' };
    const r = checkFood(draft, stored);
    expect(r.ok && r.food).toMatchObject({ ...stored, name: 'Bar 2' });
  });

  it('a new serving size changes nothing else', () => {
    const stored = {
      name: 'Bar',
      serving_qty: 100,
      serving_unit: 'g',
      kcal_per_serving: 400,
      protein_g: 1,
      carb_g: 2,
      fat_g: 3,
    };
    const r = checkFood({ ...foodDraft(stored), qty: '50' }, stored);
    expect(r.ok && r.food).toMatchObject({ serving_qty: 50, kcal_per_serving: 400, protein_g: 1 });
  });
});

describe('in kJ', () => {
  it('calories are typed in kJ and stored in kcal', () => {
    const r = checkFood(typed({ numbers: { ...typed().numbers, kcal_per_serving: '1590' } }), {}, 'kJ');
    expect(r.ok && r.food.kcal_per_serving).toBeCloseTo(1590 / 4.184, 6);
    expect(r.ok && r.food.protein_g).toBe(13);
  });

  it('untouched, they stay exactly as stored', () => {
    const stored = { ...(checkFood(typed()) as { food: object }).food, kcal_per_serving: 123.456789 };
    const draft = foodDraft(stored, 'kJ');
    expect(draft.numbers.kcal_per_serving).toBe('516.54');
    const r = checkFood({ ...draft, name: 'New' }, stored, 'kJ');
    expect(r.ok && r.food.kcal_per_serving).toBe(123.456789);
  });

  it('are compared with the macros in the same unit', () => {
    const d = (kj: string) => typed({ numbers: { ...typed().numbers, kcal_per_serving: kj } });
    expect(calorieMismatch(d('1485'), 'kJ')).toBeNull();
    expect(calorieMismatch(d('355'), 'kJ')).toBe(355);
  });
});

describe('calorieMismatch', () => {
  const of = (kcal: string, p: string, c: string, f: string) =>
    calorieMismatch(typed({ numbers: { kcal_per_serving: kcal, protein_g: p, carb_g: c, fat_g: f } }));
  it('is what the macros come to, when that’s far off', () => {
    expect(of('380', '13', '60', '7')).toBeNull();
    expect(of('38', '13', '60', '7')).toBe(355);
    expect(of('1590', '13', '60', '7')).toBe(355);
    expect(of('0', '0', '0', '0')).toBeNull();
    expect(of('5', '0', '0.5', '0')).toBeNull(); // rounding on a label
    expect(of('380', '', '60', '7')).toBeNull();
  });
});

describe('a serving with its weight', () => {
  const slices = (over: Partial<FoodDraft> = {}) =>
    typed({ qty: '1', unit: 'named', unitName: 'slice', weight: '30', ...over });
  const food = (d: FoodDraft) => {
    const r = checkFood(d);
    if (!r.ok) throw new Error(r.reason);
    return r.food;
  };

  it('counts in grams, with the serving as one way to log it', () => {
    expect(food(slices())).toMatchObject({
      serving_qty: 30,
      serving_unit: 'g',
      kcal_per_serving: 380,
      servings: [{ label: 'slice', base_amount: 30 }],
    });
  });

  it('of several is shared among them, before the other servings', () => {
    const servings = [{ key: 'x', label: 'pack', amount: '250' }];
    expect(food(slices({ qty: '4', unitName: 'pieces', weight: '100', servings }))).toMatchObject({
      serving_qty: 100,
      servings: [
        { label: 'pieces', base_amount: 25 },
        { label: 'pack', base_amount: 250 },
      ],
    });
  });

  it('in ounces is grams, and in cups milliliters', () => {
    expect(food(slices({ weight: '1', weightUnit: 'oz' })).serving_qty).toBeCloseTo(28.35, 2);
    const cup = food(slices({ unitName: 'glass', weight: '1', weightUnit: 'cup' }));
    expect(cup.serving_unit).toBe('ml');
    expect(cup.servings![0]!.base_amount).toBeCloseTo(236.59, 2);
  });

  it('left out, counts in the serving itself', () => {
    expect(food(slices({ weight: ' ' }))).toMatchObject({
      serving_qty: 1,
      serving_unit: 'slice',
      servings: [],
    });
    // Typed before another unit was picked.
    expect(food(slices({ unit: 'g', qty: '100' }))).toMatchObject({ serving_qty: 100, servings: [] });
  });

  it('says what’s wrong with it', () => {
    expect(reason(slices({ weight: '0' }))).toBe('Weight: The amount must be more than 0.');
    expect(reason(slices({ servings: [{ key: 'x', label: 'Slice', amount: '5' }] }))).toBe(
      'Two servings are called “Slice”.',
    );
  });
});
