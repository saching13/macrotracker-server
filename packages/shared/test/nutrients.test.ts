import { describe, expect, it } from 'vitest';
import {
  LABEL_DAILY_VALUES,
  NUTRIENTS,
  nutrientsProblem,
  parseNutrients,
  scaleNutrients,
} from '../src/nutrients.js';
import { syncRowSchemas } from '../src/sync/rows.js';

describe('the nutrient list', () => {
  it('is minerals then vitamins, with the US daily values', () => {
    expect(NUTRIENTS.map((n) => `${n.group} ${n.key} ${n.dailyValue} ${n.unit}`)).toEqual([
      'mineral calcium 1300 mg',
      'mineral iron 18 mg',
      'mineral magnesium 420 mg',
      'mineral phosphorus 1250 mg',
      'mineral potassium 4700 mg',
      'mineral zinc 11 mg',
      'mineral copper 0.9 mg',
      'mineral manganese 2.3 mg',
      'mineral selenium 55 µg',
      'vitamin vitamin_a 900 µg',
      'vitamin vitamin_c 90 mg',
      'vitamin vitamin_d 20 µg',
      'vitamin vitamin_e 15 mg',
      'vitamin vitamin_k 120 µg',
      'vitamin thiamin 1.2 mg',
      'vitamin riboflavin 1.3 mg',
      'vitamin niacin 16 mg',
      'vitamin pantothenic_acid 5 mg',
      'vitamin vitamin_b6 1.7 mg',
      'vitamin folate 400 µg',
      'vitamin vitamin_b12 2.4 µg',
    ]);
  });

  it('names the label’s daily values by the food columns they go with', () => {
    expect(LABEL_DAILY_VALUES).toEqual({
      fat_g: 78,
      saturated_fat_g: 20,
      cholesterol_mg: 300,
      sodium_mg: 2300,
      carb_g: 275,
      fiber_g: 28,
      protein_g: 50,
    });
    expect(Object.keys(syncRowSchemas.foods.shape)).toEqual(
      expect.arrayContaining(Object.keys(LABEL_DAILY_VALUES)),
    );
  });
});

describe('parseNutrients', () => {
  it('reads what is there and leaves out what is not', () => {
    expect(parseNutrients('{"calcium":120.5,"vitamin_c":0}')).toEqual({ calcium: 120.5, vitamin_c: 0 });
  });

  it.each([null, undefined, '', '{', 'null', '3', '"calcium"', '[1]'])('gives nothing for %j', (json) => {
    expect(parseNutrients(json)).toEqual({});
  });

  it('drops keys and values it does not understand', () => {
    expect(
      parseNutrients(
        '{"iron":2,"unobtainium":1,"zinc":"3","copper":-1,"folate":null,"niacin":1e999,"__proto__":{"calcium":1}}',
      ),
    ).toEqual({ iron: 2 });
  });
});

describe('scaleNutrients', () => {
  it('scales each value and adds none', () => {
    const per100 = { potassium: 358, vitamin_c: 8.5 };
    expect(scaleNutrients(per100, 2)).toEqual({ potassium: 716, vitamin_c: 17 });
    expect(per100.potassium).toBe(358);
    expect(scaleNutrients({}, 3)).toEqual({});
  });
});

describe('the nutrients column', () => {
  const ok = [null, '{}', '{"calcium":120,"vitamin_b12":0.4}'];
  const bad = [
    '',
    '{',
    'null',
    '[]',
    '3',
    '{"unobtainium":1}',
    '{"toString":1}',
    '{"__proto__":1}',
    '{"calcium":"120"}',
    '{"calcium":null}',
    '{"calcium":-1}',
    '{"calcium":1e999}',
    `{"calcium":1${' '.repeat(4000)}}`,
  ];
  const column = syncRowSchemas.foods.shape.nutrients;
  it.each(ok)('takes %j', (v) => expect(column.safeParse(v).success).toBe(true));
  it.each(bad)('refuses %j', (v) => expect(column.safeParse(v).success).toBe(false));

  it('says what is wrong', () => {
    expect(nutrientsProblem('{"calcium":1}')).toBeNull();
    expect(nutrientsProblem('{')).toBe('not a JSON object');
    expect(nutrientsProblem('{"unobtainium":1}')).toBe('unknown nutrient unobtainium');
  });
});
