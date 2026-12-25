import type { Macros } from '@macrotracker/shared';
import type { DayTargets } from '../../src/data/types';
import { caloriesFigure } from '../../src/diary/calories';
import { widgetDay } from '../../src/widget/figures';

/* The old app's cases (its test/home_widget/widget_snapshot_test.dart), in the Diary's words. */

const target: DayTargets = {
  kcal: 2150,
  protein_g: 150,
  carb_g: 220,
  fat_g: 70,
  effective_date: '2026-09-21',
  weekday: null,
};
const ate = (kcal: number, protein_g = 0, carb_g = 0, fat_g = 0): Macros => ({
  kcal,
  protein_g,
  carb_g,
  fat_g,
});
const day = (totals: Macros, targets: DayTargets | null = target, unit = 'kcal') =>
  widgetDay({ totals, targets }, unit);

it('left today, with progress and macros against the targets', () => {
  expect(day(ate(1200.4, 80.2, 130, 35.6))).toEqual({
    number: '950',
    words: 'kcal left',
    detail: '1,200 of 2,150',
    percent: 56,
    macros: [
      ['Protein', '80 / 150 g'],
      ['Carbs', '130 / 220 g'],
      ['Fat', '36 / 70 g'],
    ],
    spoken: '950 kcal left, 1,200 of 2,150. Protein: 80 of 150 g. Carbs: 130 of 220 g. Fat: 36 of 70 g',
  });
});

it('over the target says by how much, and the bar is full', () => {
  expect(day(ate(2400))).toMatchObject({ number: '250', words: 'kcal over', percent: 100 });
});

it('a fresh day has the whole target left', () => {
  expect(day(ate(0))).toMatchObject({
    number: '2,150',
    words: 'kcal left',
    percent: 0,
    macros: [
      ['Protein', '0 / 150 g'],
      ['Carbs', '0 / 220 g'],
      ['Fat', '0 / 70 g'],
    ],
  });
});

it('without targets shows what was eaten, and no bar', () => {
  expect(day(ate(640, 30, 70, 20), null)).toEqual({
    number: '640',
    words: 'kcal eaten',
    detail: null,
    percent: null,
    macros: [
      ['Protein', '30 g'],
      ['Carbs', '70 g'],
      ['Fat', '20 g'],
    ],
    spoken: '640 kcal eaten. Protein: 30 g. Carbs: 70 g. Fat: 20 g',
  });
  expect(day(ate(0), null).number).toBe('0');
});

it('in kJ for who uses kJ', () => {
  expect(day(ate(1000), target, 'kj')).toMatchObject({ number: '4,812', words: 'kJ left' });
});

it.each([1200.4, 1200.5, 2149.6, 2150.4])('has the Diary’s number at %s kcal', (kcal) => {
  const { number, words } = caloriesFigure({ totals: ate(kcal), targets: target }, 'left', 'kcal');
  expect(day(ate(kcal))).toMatchObject({ number, words });
});
