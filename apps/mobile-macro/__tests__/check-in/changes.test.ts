import type { engine, Macros } from '@macrotracker/shared';
import { weekChanges } from '../../src/check-in/changes';

const target = (kcal: number, proteinG = 144, carbG = 200, fatG = 60): engine.EngineTargets => ({
  kcal,
  proteinG,
  carbG,
  fatG,
  effectiveDate: null,
});
const macros = (kcal: number, protein_g = 144, carb_g = 200, fat_g = 60): Macros => ({
  kcal,
  protein_g,
  carb_g,
  fat_g,
});
const week = <T>(day: T, monday: T = day): T[] => [monday, day, day, day, day, day, day];

it('has each weekday’s targets before and after, Monday first', () => {
  const changes = weekChanges(week(macros(2100)), week(target(2100), target(2050, 150)));
  expect(changes.map((c) => c.weekday)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(changes[0]).toEqual({
    weekday: 1,
    before: macros(2100),
    after: macros(2050, 150),
    same: false,
  });
  expect(changes.slice(1).every((c) => c.same)).toBe(true);
});

it('a day is the same when every number reads the same', () => {
  const [same] = weekChanges(week(macros(2100.2, 144.4)), week(target(2099.8, 143.6)));
  expect(same!.same).toBe(true);
  for (const after of [target(2101), target(2100, 145), target(2100, 144, 201), target(2100, 144, 200, 61)]) {
    expect(weekChanges(week(macros(2100)), week(after))[0]!.same).toBe(false);
  }
});

it('a day that had no target isn’t the same', () => {
  const changes = weekChanges(week<Macros | null>(macros(2100), null), week(target(2100)));
  expect(changes.map((c) => c.same)).toEqual([false, true, true, true, true, true, true]);
  expect(changes[0]!.before).toBeNull();
  // Nor when the days before aren't known at all.
  expect(weekChanges([], week(target(2100))).every((c) => c.before === null && !c.same)).toBe(true);
});
