import {
  EQUIPMENT,
  EXERCISE_TYPES,
  FITNESS_SYNC,
  FITNESS_TABLES,
  fitnessRowSchemas,
  MUSCLE_GROUPS,
  RPE_VALUES,
  SET_TYPES,
  type FitnessTable,
} from '@macrotracker/shared';
import { describe, expect, it } from 'vitest';
import { FITNESS_DOMAIN, Rejection, validateRow, wireRow } from '../../src/services/sync.js';
import { fitSampleRow } from '../fixtures/fitness-rows.js';

const validate = (table: FitnessTable, row: Record<string, unknown>) =>
  validateRow(table, row, FITNESS_DOMAIN);

function rejection(fn: () => unknown): Rejection {
  try {
    fn();
  } catch (err) {
    if (err instanceof Rejection) return err;
    throw err;
  }
  throw new Error('expected a Rejection');
}

describe('fitness rows', () => {
  it('use Hevy’s vocabularies', () => {
    expect(EXERCISE_TYPES).toHaveLength(8);
    expect(EQUIPMENT).toHaveLength(9);
    expect(MUSCLE_GROUPS).toHaveLength(20);
    expect(SET_TYPES).toEqual(['normal', 'warmup', 'dropset', 'failure', 'rest_pause']);
    expect(RPE_VALUES).toEqual([6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10]);
    expect(FITNESS_SYNC.schema).toEqual({ min: 1, max: 1 });
    expect(FITNESS_TABLES.every((t) => t.startsWith('fit_'))).toBe(true);
  });

  it.each(FITNESS_TABLES)('%s: the Postgres table has exactly the row’s columns', (table) => {
    const sp = FITNESS_DOMAIN.specs.get(table)!;
    expect(sp.props.map(([wire]) => wire).sort()).toEqual(Object.keys(fitnessRowSchemas[table].shape).sort());
  });

  it.each(FITNESS_TABLES)('%s: a sample row validates and round-trips unchanged', (table) => {
    const row = fitSampleRow(table);
    const { values } = validate(table, row);
    expect(wireRow(table, values, FITNESS_DOMAIN)).toStrictEqual(row);
  });

  it('refuses values outside the vocabularies', () => {
    const cases: [FitnessTable, Record<string, unknown>][] = [
      ['fit_exercises', { type: 'weight' }],
      ['fit_exercises', { equipment: 'cable' }],
      ['fit_exercises', { primary_muscle: 'middle_back' }],
      ['fit_exercises', { secondary_muscles: ['chest', 'pecs'] }],
      ['fit_exercises', { archived: 0 }],
      ['fit_workout_sets', { type: 'drop' }],
      ['fit_workout_sets', { rpe: 6.25 }],
      ['fit_workout_sets', { rpe: 5.5 }],
      ['fit_workout_sets', { rir: -1 }],
      ['fit_workout_sets', { weight_kg: -5 }],
      ['fit_workouts', { started_at: '2026-10-30 06:30' }],
      ['fit_routine_exercises', { progression: { rule: 'linear', increment: 5, increment_unit: 'lbs' } }],
      ['fit_progress_photos', { content_type: 'image/png' }],
      ['fit_settings', { id: 'other' }],
      ['fit_settings', { unit_weight: 'lbs' }],
      [
        'fit_schedule',
        {
          slots: [
            { slot: 1, routine_id: null },
            { slot: 1, routine_id: null },
          ],
        },
      ],
    ];
    for (const [table, patch] of cases) {
      const err = rejection(() => validate(table, fitSampleRow(table, patch)));
      expect(err.code, JSON.stringify(patch)).toBe('invalid_row');
    }
  });

  it('checks ranges that span two columns', () => {
    expect(
      rejection(() => validate('fit_routine_sets', fitSampleRow('fit_routine_sets', { reps_min: 12 })))
        .message,
    ).toMatch(/reps_min/);
    expect(
      rejection(() => validate('fit_settings', fitSampleRow('fit_settings', { goal_weight_min_kg: 90 })))
        .message,
    ).toMatch(/goal_weight/);
    expect(() =>
      validate('fit_routine_sets', fitSampleRow('fit_routine_sets', { reps_min: 8, reps_max: null })),
    ).not.toThrow();
    expect(
      rejection(() =>
        validate(
          'fit_workouts',
          fitSampleRow('fit_workouts', {
            started_at: '2026-10-30T07:00:00.000Z',
            ended_at: '2026-10-30T06:00:00.000Z',
          }),
        ),
      ).message,
    ).toMatch(/ended_at/);
    expect(
      rejection(() =>
        validate('fit_schedule_moves', fitSampleRow('fit_schedule_moves', { to_date: '2026-11-02' })),
      ).message,
    ).toMatch(/same day/);
  });

  it('keeps weekly schedule slots to ISO weekdays', () => {
    const slots = [{ slot: 0, routine_id: null }];
    expect(
      rejection(() => validate('fit_schedule', fitSampleRow('fit_schedule', { slots }))).message,
    ).toMatch(/weekdays/);
    expect(() =>
      validate('fit_schedule', fitSampleRow('fit_schedule', { mode: 'rotation', slots })),
    ).not.toThrow();
  });

  it('refuses macro tables', () => {
    expect(rejection(() => validateRow('foods' as FitnessTable, {}, FITNESS_DOMAIN)).code).toBe(
      'unknown_table',
    );
  });
});
