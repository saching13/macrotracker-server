import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  closestWord,
  correctSearch,
  foodVocabulary,
  rankFoods,
  searchFoods,
  searchTerms,
  synonymPattern,
} from '../src/foods/index.js';

/** The Flutter app's own answers (scripts/gen-food-fixtures.sh). */
const fixture = JSON.parse(
  readFileSync(new URL('../../../fixtures/foods/search.json', import.meta.url), 'utf8'),
) as {
  foods: { name: string; brand?: string; is_favorite?: 0 | 1 }[];
  cases: { q: string; corrected?: string; found: number[] }[];
};

describe('searchTerms', () => {
  it('strips plurals and adds synonyms', () => {
    expect(searchTerms('Soya Chunks')).toEqual({
      terms: [
        ['soya', 'soy*'],
        ['chunk', 'textured', 'nugget'],
      ],
      text: 'soya chunks',
    });
    expect(searchTerms('berries').terms).toEqual([['berry']]);
    expect(searchTerms('tomatoes').terms).toEqual([['tomato']]);
    expect(searchTerms('grass').terms).toEqual([['grass']]);
  });

  it('ignores case and punctuation', () => {
    expect(searchTerms('  Chicken,  BREAST!').text).toBe('chicken breast');
    expect(searchTerms('   ').terms).toEqual([]);
  });

  it('does not mistake a word for a property of an object', () => {
    expect(searchTerms('constructor').terms).toEqual([['constructor']]);
  });
});

describe('correctSearch', () => {
  const words = foodVocabulary(['Chicken breast', 'Soy protein isolate', 'Yogurt, plain']);

  it('fixes one edit in short words and two in long ones', () => {
    expect(correctSearch('chiken breast', words)?.text).toBe('chicken breast');
    expect(correctSearch('yogrut', words)?.text).toBe('yogurt');
    expect(correctSearch('syoya chunks', words)?.terms[0]).toEqual(['soya', 'soy*']);
  });

  it('leaves right words and very short ones alone', () => {
    expect(correctSearch('chicken breast', words)).toBeNull();
    expect(correctSearch('xyz', words)).toBeNull();
    expect(closestWord('egg', ['eggs', 'fig'])).toBeNull();
  });
});

it('matches synonyms as whole words, or as a start with *', () => {
  const cheese = new RegExp(synonymPattern('cheese'), 'i');
  expect(['Cheese, cottage', 'Cottage cheeses', 'Cheeseburger'].map((n) => cheese.test(n))).toEqual([
    true,
    true,
    false,
  ]);
  const soy = new RegExp(synonymPattern('soy*'), 'i');
  expect(['Soybeans', 'Hoisoya'].map((n) => soy.test(n))).toEqual([true, false]);
});

describe('rankFoods', () => {
  it('finds nothing for an empty search', () => {
    expect(rankFoods([{ name: 'Egg' }], searchTerms(' '))).toEqual([]);
  });

  it('puts favorites first, then typed matches before synonyms, then short names', () => {
    const foods = [
      { name: 'Yogurt' },
      { name: 'Curd rice with peas' },
      { name: 'Curd', brand: null },
      { name: 'Yogurt, plain, starred', is_favorite: 1 },
      { name: 'Yogurtland cup' },
    ];
    expect(rankFoods(foods, searchTerms('curd')).map((f) => f.name)).toEqual([
      'Yogurt, plain, starred',
      'Curd',
      'Curd rice with peas',
      'Yogurt',
    ]);
  });

  it('gives at most the asked number and leaves the list alone', () => {
    const foods = [{ name: 'Egg white' }, { name: 'Egg' }];
    expect(rankFoods(foods, searchTerms('egg'), 1)).toEqual([{ name: 'Egg' }]);
    expect(foods[0]!.name).toBe('Egg white');
  });
});

describe("the Flutter app's answers", () => {
  let words: Set<string> | undefined;
  const vocabulary = () => (words ??= foodVocabulary(fixture.foods.map((f) => f.name)));

  it('covers enough', () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(200);
    expect(fixture.cases.filter((c) => c.corrected).length).toBeGreaterThanOrEqual(30);
  });

  it.each(fixture.cases)('"$q"', ({ q, corrected, found }) => {
    const r = searchFoods(fixture.foods, q, vocabulary);
    expect(r.foods.map((f) => f.name)).toEqual(found.map((i) => fixture.foods[i]!.name));
    expect(r.corrected ?? undefined).toBe(corrected);
  });
});
