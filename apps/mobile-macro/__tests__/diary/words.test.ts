import type { DiaryEntry } from '../../src/data/types';
import { caloriesFigure, shareOf } from '../../src/diary/calories';
import {
  dayTitle,
  diaryHoursText,
  entryAmount,
  hourLabel,
  minuteLabel,
  timeLabel,
} from '../../src/ui/format';
import { timeline } from '../../src/diary/timeline';

const entry = (time: string, kcal = 100) => ({ id: time, time, kcal }) as DiaryEntry;
const span = (entries: DiaryEntry[], from = 7, to = 22) => {
  const rows = timeline(entries, { from, to }, null);
  return [rows[0]!.hour, rows.at(-1)!.hour, rows.length];
};

describe('the timeline', () => {
  it('has a row from the first hour to the last, both included', () => {
    expect(span([])).toEqual([7, 22, 16]);
    expect(span([], 0, 24)).toEqual([0, 23, 24]);
  });
  it('stretches to food before and after, and only as far as needed', () => {
    expect(span([entry('03:10')])).toEqual([3, 22, 20]);
    expect(span([entry('03:10'), entry('23:50')])).toEqual([3, 23, 21]);
  });
  it('stretches to the current hour, before the first and after the last', () => {
    const hours = (now: number | null) => timeline([], { from: 7, to: 22 }, now).map((r) => r.hour);
    expect([hours(23)[0], hours(23).at(-1)]).toEqual([7, 23]);
    expect([hours(2)[0], hours(2).at(-1)]).toEqual([2, 22]);
    expect(hours(12)).toEqual(hours(null));
  });
  it('puts each food under its hour with the hour’s calories', () => {
    const rows = timeline(
      [entry('08:00', 100.4), entry('08:59', 50.4), entry('09:00')],
      { from: 8, to: 9 },
      null,
    );
    expect(rows.map((r) => [r.hour, r.entries.length, r.kcal])).toEqual([
      [8, 2, 150.8],
      [9, 1, 100],
    ]);
  });
});

describe('times', () => {
  it('on a 12-hour clock', () => {
    expect([0, 7, 12, 22].map((h) => hourLabel(h, false))).toEqual(['12 AM', '7 AM', '12 PM', '10 PM']);
    expect(['00:05', '08:10', '12:45', '16:30'].map((t) => minuteLabel(t, false))).toEqual([
      '12:05',
      '8:10',
      '12:45',
      '4:30',
    ]);
    expect(timeLabel('16:30', false)).toBe('4:30 PM');
    expect(diaryHoursText({ from: 7, to: 24 }, false)).toBe('7 AM – 11 PM');
  });
  it('on a 24-hour clock', () => {
    expect(hourLabel(7, true)).toBe('07:00');
    expect(minuteLabel('16:30', true)).toBe('16:30');
    expect(timeLabel('08:10', true)).toBe('08:10');
  });
});

it('names the day', () => {
  const today = '2026-01-01';
  expect(
    ['2026-01-01', '2025-12-31', '2026-01-02', '2026-01-06', '2025-12-22'].map((d) => dayTitle(d, today)),
  ).toEqual(['Today', 'Yesterday', 'Tomorrow', 'Tue, Jan 6', 'Mon, Dec 22, 2025']);
});

it('leaves out an amount whose unit isn’t known', () => {
  expect(entryAmount({ amount: 1.5, unit: 'cup' })).toBe('1.5 cup');
  expect(entryAmount({ amount: 80, unit: null })).toBeNull();
  expect(entryAmount({ amount: null, unit: null })).toBeNull();
});

describe('calories', () => {
  const day = (kcal: number, target: number | null) => ({
    totals: { kcal, protein_g: 0, carb_g: 0, fat_g: 0 },
    targets:
      target === null
        ? null
        : { kcal: target, protein_g: 1, carb_g: 1, fat_g: 1, effective_date: '2026-01-01', weekday: null },
  });
  it('left and eaten add up, however they round', () => {
    expect(caloriesFigure(day(1046.5, 2350.4), 'left', 'kcal')).toEqual({
      number: '1,303',
      words: 'kcal left',
      detail: '1,047 of 2,350',
      share: 1047 / 2350,
    });
    expect(caloriesFigure(day(1046.5, 2350.4), 'eaten', 'kcal')).toMatchObject({
      number: '1,047',
      words: 'kcal eaten',
      detail: '1,303 left',
    });
  });
  it('past the target says over', () => {
    expect(caloriesFigure(day(2500, 2350), 'left', 'kcal')).toMatchObject({
      number: '150',
      words: 'kcal over',
      share: 1,
    });
    expect(caloriesFigure(day(2500, 2350), 'eaten', 'kcal').detail).toBe('150 over');
  });
  it('without targets says what was eaten', () => {
    expect(caloriesFigure(day(500, null), 'left', 'kcal')).toEqual({
      number: '500',
      words: 'kcal eaten',
      detail: null,
      share: null,
    });
  });
  it('in kJ', () => {
    expect(caloriesFigure(day(100, 200), 'left', 'kj')).toMatchObject({ number: '419', words: 'kJ left' });
  });
  it('a target of 0 is full once anything is eaten', () => {
    expect([shareOf(0, 0), shareOf(5, 0), shareOf(-1, 10)]).toEqual([0, 1, 0]);
  });
});
