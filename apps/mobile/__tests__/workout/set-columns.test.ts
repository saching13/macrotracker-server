import { EXERCISE_TYPES } from '@macrotracker/shared';
import { FIELDS } from '../../src/workout/fields';
import { fitColumns } from '../../src/workout/ui/set-columns';

describe('the set table', () => {
  it.each(EXERCISE_TYPES.flatMap((type) => [320, 360, 375, 390, 440].map((width) => [type, width] as const)))(
    '%s fits a %i-point phone at every text size',
    (type, width) => {
      for (const fontScale of [0.82, 1, 1.12, 1.35, 2, 3.12]) {
        const t = fitColumns({ width, fontScale }, { type, check: true, stopwatch: true });
        const columns = ['set', ...FIELDS[type], 'effort', 'check'] as const;
        const stopwatch = FIELDS[type].includes('duration') ? 28 : 0;
        const used = 16 + columns.reduce((n, c) => n + t.width(c), 0) + stopwatch + 6 * columns.length; // Previous is a column too
        // The card is the screen less its margins.
        expect(used + (t.previousBeside ? 52 : 0)).toBeLessThanOrEqual(width - 32);
      }
    },
  );

  it('keeps Previous beside the values where there’s room', () => {
    const at = (width: number, fontScale: number) =>
      fitColumns({ width, fontScale }, { type: 'weight_reps', check: true, stopwatch: true }).previousBeside;
    expect(at(390, 1)).toBe(true);
    expect(at(375, 1)).toBe(true);
    expect(at(320, 1)).toBe(false);
    expect(at(390, 1.35)).toBe(false);
  });
});
