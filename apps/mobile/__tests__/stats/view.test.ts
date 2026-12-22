import {
  type LoggedWorkout,
  type MuscleRecovery,
  type Overview,
  type StrengthResult,
  exerciseRecords,
  statsContext,
} from '@macrotracker/shared';
import { muscleSetTotals, overview, trainedDays } from '../../src/stats/compute';
import { liftOf, localRows, statsData } from '../../src/stats/data';
import {
  NO_FILTER,
  defaultReportDate,
  distributionRows,
  durationText,
  filterLibrary,
  frequencyShades,
  hoursThisWeek,
  isCalendarDate,
  muscleRangeOf,
  muscleRows,
  periodLabel,
  rangeFrequencyShades,
  rangeOf,
  rangeVolumeShades,
  reportDay,
  reportDateParam,
  recordCards,
  recoveryShades,
  setCountRows,
  setRecordRows,
  stepReport,
  strengthView,
  trendBars,
  volumeShades,
  weekFigure,
  weekStrip,
} from '../../src/stats/view';
import { buildLibrary, customExerciseRow } from '../../src/workout/library';
import type {
  CachedCatalogExercise,
  ExerciseRow,
  LibraryExercise,
  WorkoutRow,
} from '../../src/workout/types';

const cat = (
  id: string,
  title: string,
  extra: Partial<CachedCatalogExercise> = {},
): CachedCatalogExercise => ({
  id,
  title,
  type: 'weight_reps',
  equipment: 'barbell',
  primary_muscle: 'chest',
  secondary_muscles: ['triceps'],
  aliases: [],
  category: 'strength',
  media: [],
  ...extra,
});

describe('profile header', () => {
  it('durations and "hours this week"', () => {
    expect(durationText(45 * 60)).toBe('45 min');
    expect(durationText(3600)).toBe('1 h');
    expect(durationText(3900)).toBe('1 h 5 min');
    expect(hoursThisWeek(3600)).toBe('1 hour this week');
    expect(hoursThisWeek(5400)).toBe('1.5 hours this week');
    expect(hoursThisWeek(0)).toBe('0 hours this week');
  });

  it('this week’s figure for each metric', () => {
    const week = { workouts: 2, duration_s: 5400, volume_kg: 1000, sets: 9, reps: 1 };
    expect(weekFigure(week, 'duration', 'kg')).toBe('1.5 hours this week');
    expect(weekFigure(week, 'volume', 'lb')).toBe('2,205 lb this week');
    expect(weekFigure(week, 'reps', 'kg')).toBe('1 rep this week');
    expect(weekFigure({ ...week, reps: 1234 }, 'reps', 'kg')).toBe('1,234 reps this week');
  });

  it('trend bars in the user’s units', () => {
    const pts = [
      { start: '2026-11-30', value: 1000 },
      { start: '2026-12-07', value: 0 },
    ];
    expect(trendBars(pts, 'volume', 'lb')).toEqual([
      { key: '2026-11-30', label: 'Nov 30', value: 2204.62, text: '2,205 lb' },
      { key: '2026-12-07', label: 'Dec 7', value: 0, text: '0 lb' },
    ]);
    expect(trendBars([{ start: '2026-11-30', value: 5400 }], 'duration', 'kg')[0]).toMatchObject({
      value: 1.5,
      text: '1 h 30 min',
    });
    expect(trendBars([{ start: '2026-11-30', value: 1234 }], 'reps', 'kg')[0]!.text).toBe('1,234 reps');
  });

  it('the 7-day strip', () => {
    const days = [
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
    ];
    const o = {
      last_7_days: {
        days: days.map((date, i) => ({ date, workouts: i % 3 === 0 ? 1 : 0, is_today: i === 6 })),
      },
    } as Overview;
    const strip = weekStrip(o);
    expect(strip.map((d) => d.letter).join('')).toBe('FSSMTWT');
    expect(strip.filter((d) => d.trained).map((d) => d.date)).toEqual([
      '2026-12-04',
      '2026-12-07',
      '2026-12-10',
    ]);
    expect(strip.at(-1)!.today).toBe(true);
  });
});

describe('body graph shades', () => {
  it('volume is against the most-trained muscle', () => {
    const o = {
      last_7_days: {
        muscles: [
          { muscle: 'chest', sets: 8 },
          { muscle: 'triceps', sets: 4 },
          { muscle: 'biceps', sets: 1 },
        ],
      },
    } as Overview;
    expect(volumeShades(o)).toEqual([
      { muscle: 'chest', intensity: 1, tone: 'load', text: '8 sets' },
      { muscle: 'triceps', intensity: 0.5, tone: 'load', text: '4 sets' },
      { muscle: 'biceps', intensity: 0.125, tone: 'load', text: '1 set' },
    ]);
  });

  it('frequency counts days, most first', () => {
    const s = frequencyShades(
      new Map([
        ['biceps', 1],
        ['chest', 3],
        ['lats', 0],
      ]),
      7,
    );
    expect(s.map((x) => [x.muscle, x.text])).toEqual([
      ['chest', '3 days'],
      ['biceps', '1 day'],
    ]);
    expect(s[0]!.intensity).toBe(0.75);
  });

  it('recovery tones run from fatigued to fresh; untrained muscles are left out', () => {
    const r = (muscle: MuscleRecovery['muscle'], score: number, recent_sets: number): MuscleRecovery => ({
      muscle,
      score,
      recent_sets,
      load: 0,
      last_trained_at: recent_sets ? '2026-12-08T18:00:00.000Z' : null,
      hours_since: recent_sets ? 14 : null,
    });
    const s = recoveryShades([
      r('chest', 30, 8),
      r('quadriceps', 70, 4),
      r('lats', 95, 2),
      r('calves', 100, 0),
    ]);
    expect(s.map((x) => [x.muscle, x.tone, x.text])).toEqual([
      ['chest', 'fatigued', 'Fatigued, 30%'],
      ['quadriceps', 'recovering', 'Recovering, 70%'],
      ['lats', 'fresh', 'Fresh, 95%'],
    ]);
    expect(s[0]!.intensity).toBeCloseTo(0.7);
  });

  it('trained days count a day once, however many workouts it had', () => {
    const w = (id: string, date: string): WorkoutRow => ({
      id,
      routine_id: null,
      schedule_slot: null,
      title: id,
      notes: null,
      started_at: `${date}T08:00:00.000Z`,
      ended_at: `${date}T09:00:00.000Z`,
      local_date: date,
    });
    const we = (id: string, workout_id: string, exercise_id: string) => ({
      id,
      workout_id,
      exercise_id,
      exercise_title: exercise_id,
      substituted_for: null,
      position: 0,
      superset_group: null,
      notes: null,
    });
    const set = (id: string, workout_exercise_id: string, type: 'normal' | 'warmup' = 'normal') => ({
      id,
      workout_exercise_id,
      position: 0,
      type,
      weight_kg: 60,
      reps: 5,
      duration_s: null,
      distance_m: null,
      rpe: null,
      rir: null,
      custom_metric: null,
      completed_at: null,
      target_weight_kg: null,
      target_reps: null,
      target_reason: null,
    });
    const lib = buildLibrary([cat('bench', 'Bench')], []);
    const d = statsData(
      {
        workouts: [w('a', '2026-12-08'), w('b', '2026-12-08'), w('c', '2026-12-09'), w('d', '2026-12-10')],
        exercises: [
          we('ea', 'a', 'bench'),
          we('eb', 'b', 'bench'),
          we('ec', 'c', 'bench'),
          we('ed', 'd', 'bench'),
        ],
        // Only a warm-up on the 10th: not a day the muscle was trained.
        sets: [set('1', 'ea'), set('2', 'eb'), set('3', 'ec'), set('4', 'ed', 'warmup')],
      },
      lib,
    );
    expect(trainedDays(d, { from: '2026-12-04', to: '2026-12-10' })).toEqual(
      new Map([
        ['chest', 2],
        ['triceps', 2],
      ]),
    );
  });
});

describe('muscles over a range', () => {
  it('ranges end today; all time starts at the first workout', () => {
    const today = '2026-12-10';
    expect(muscleRangeOf('7d', today, null)).toEqual({ from: '2026-12-04', to: today });
    expect(muscleRangeOf('30d', today, null)).toEqual({ from: '2026-11-11', to: today });
    expect(muscleRangeOf('all', today, '2025-03-02')).toEqual({ from: '2025-03-02', to: today });
  });

  it('volume shades scale to the range’s busiest muscle', () => {
    expect(
      rangeVolumeShades([
        { muscle: 'chest', sets: 80 },
        { muscle: 'biceps', sets: 20.5 },
        { muscle: 'neck', sets: 0 },
      ]),
    ).toEqual([
      { muscle: 'chest', intensity: 1, tone: 'load', text: '80 sets' },
      { muscle: 'biceps', intensity: 20.5 / 80, tone: 'load', text: '20.5 sets' },
    ]);
    expect(rangeVolumeShades([])).toEqual([]);
  });

  it('frequency of 7 days or fewer counts days; past that it is the average a week', () => {
    const days = new Map([
      ['chest', 3],
      ['biceps', 1],
    ] as const);
    const to = '2026-12-10';
    expect(rangeFrequencyShades(days, { from: '2026-12-04', to })).toEqual(frequencyShades(days, 7));
    // All time, begun 3 days ago: still out of a week.
    expect(rangeFrequencyShades(days, { from: '2026-12-08', to })).toEqual(frequencyShades(days, 7));
    // Four weeks.
    const month = rangeFrequencyShades(
      new Map([
        ['chest', 8],
        ['biceps', 4],
        ['lats', 5],
        ['quadriceps', 28],
        ['neck', 0],
      ]),
      { from: '2026-11-13', to },
    );
    expect(month.map((s) => [s.muscle, s.intensity, s.text])).toEqual([
      ['quadriceps', 1, '7 days a week'],
      ['chest', 0.5, '2 days a week'],
      ['lats', 0.3125, '1.3 days a week'],
      ['biceps', 0.25, '1 day a week'],
    ]);
    const year = rangeFrequencyShades(new Map([['chest', 1]]), { from: '2025-12-11', to });
    expect(year[0]!.text).toBe('Under 0.1 days a week');
  });

  it('lists every muscle, the shaded ones first; what isn’t a muscle only when trained', () => {
    const rows = muscleRows(
      [
        { muscle: 'chest', intensity: 1, tone: 'load', text: '8 sets' },
        { muscle: 'cardio', intensity: 0.1, tone: 'load', text: '1 set' },
      ],
      '0 sets',
    );
    expect(rows.slice(0, 3)).toEqual([
      { muscle: 'chest', label: 'Chest', text: '8 sets' },
      { muscle: 'cardio', label: 'Cardio', text: '1 set' },
      { muscle: 'abdominals', label: 'Abdominals', text: '0 sets' },
    ]);
    expect(rows).toHaveLength(18);
    expect(rows.map((r) => r.muscle)).not.toContain('full_body');
  });

  it('the last 7 days’ volume is the overview’s', () => {
    const exercises = buildLibrary(
      [
        cat('bench', 'Bench'),
        cat('row', 'Row', { primary_muscle: 'lats', secondary_muscles: ['biceps', 'upper_back'] }),
      ],
      [],
    );
    const workouts = ['2026-12-03', '2026-12-04', '2026-12-10', '2026-12-11'].map((local_date, i) => ({
      id: `w${i}`,
      title: '',
      started_at: `${local_date}T08:00:00.000Z`,
      ended_at: `${local_date}T09:00:00.000Z`,
      local_date,
      exercises: ['bench', 'row'].map((exercise_id, position) => ({
        exercise_id,
        title: '',
        position,
        sets: (['warmup', 'normal', 'normal'] as const).slice(0, 2 + position).map((type, n) => ({
          id: `${i}-${position}-${n}`,
          type,
          position: n,
          weight_kg: 60,
          reps: 5,
          duration_s: null,
          distance_m: null,
        })),
      })),
    }));
    const d = { ...statsData({ workouts: [], exercises: [], sets: [] }, exercises), workouts };
    const today = '2026-12-10';
    const o = overview(d, today);
    const totals = muscleSetTotals(d, muscleRangeOf('7d', today, null));
    expect(totals).toEqual(o.last_7_days.muscles);
    expect(totals[0]).toEqual({ muscle: 'lats', sets: 4 });
    expect(rangeVolumeShades(totals)).toEqual(volumeShades(o));
  });
});

describe('exercise detail', () => {
  const ctx = statsContext({
    exercises: {
      bench: { title: 'Bench', type: 'weight_reps', primary_muscle: 'chest', secondary_muscles: [] },
    },
  });
  const workout = (id: string, date: string, sets: [number, number][]): LoggedWorkout => ({
    id,
    title: 'Push',
    started_at: `${date}T08:00:00.000Z`,
    ended_at: `${date}T09:00:00.000Z`,
    local_date: date,
    exercises: [
      {
        exercise_id: 'bench',
        title: 'Bench',
        position: 0,
        sets: sets.map(([weight_kg, reps], i) => ({
          id: `${id}-${i}`,
          type: 'normal',
          position: i,
          weight_kg,
          reps,
          duration_s: null,
          distance_m: null,
        })),
      },
    ],
  });
  const recs = exerciseRecords(
    'bench',
    [
      workout('w1', '2026-11-01', [[100, 5]]),
      workout('w2', '2026-11-08', [
        [90, 10],
        [110, 1],
      ]),
    ],
    ctx,
  );

  it('record cards in the user’s unit, each with the workout that holds it', () => {
    expect(recordCards(recs, 'weight_reps', 'kg', 'km')).toEqual([
      {
        kind: 'heaviest',
        label: 'Heaviest weight',
        value: '110 kg',
        detail: '× 1',
        workoutId: 'w2',
        date: '2026-11-08',
      },
      {
        kind: 'e1rm',
        label: 'Best 1RM',
        value: '120 kg',
        detail: '90 kg × 10',
        workoutId: 'w2',
        date: '2026-11-08',
      },
      {
        kind: 'best_set_volume',
        label: 'Best set volume',
        value: '900 kg',
        detail: '90 kg × 10',
        workoutId: 'w2',
        date: '2026-11-08',
      },
      {
        kind: 'session_volume',
        label: 'Session volume',
        value: '1,010 kg',
        detail: null,
        workoutId: 'w2',
        date: '2026-11-08',
      },
      {
        kind: 'most_reps',
        label: 'Most reps',
        value: '10 reps',
        detail: '90 kg × 10',
        workoutId: 'w2',
        date: '2026-11-08',
      },
    ]);
    expect(recordCards(recs, 'weight_reps', 'lb', 'km')[0]!.value).toBe('242.51 lb');
  });

  it('set records, fewest reps first', () => {
    expect(setRecordRows(recs, 'kg')).toEqual([
      { reps: 1, weight: '110 kg', workoutId: 'w2', date: '2026-11-08' },
      { reps: 5, weight: '100 kg', workoutId: 'w1', date: '2026-11-01' },
      { reps: 10, weight: '90 kg', workoutId: 'w2', date: '2026-11-08' },
    ]);
  });

  it('strength level: hidden without a standard, else ready or why it isn’t', () => {
    const base: StrengthResult = {
      lift: 'bench',
      best: { e1rm_kg: 100, workout_id: 'w1', local_date: '2026-11-01' },
      body_weight_kg: 80,
      sex: 'male',
      age: 30,
      ratio: 1.25,
      level: 'intermediate',
      thresholds: [
        { level: 'beginner', kg: 40 },
        { level: 'novice', kg: 60 },
        { level: 'intermediate', kg: 80 },
        { level: 'advanced', kg: 120 },
        { level: 'elite', kg: 160 },
      ],
      next: { level: 'advanced', kg: 120 },
    };
    expect(strengthView({ ...base, lift: null }, 'kg')).toBeNull();
    expect(strengthView({ ...base, best: null }, 'kg')).toMatchObject({ state: 'unavailable' });
    expect(strengthView({ ...base, sex: null }, 'kg')).toMatchObject({
      state: 'unavailable',
      reason: expect.stringContaining('profile'),
    });
    expect(strengthView({ ...base, body_weight_kg: null }, 'kg')).toMatchObject({
      state: 'unavailable',
      reason: expect.stringContaining('body weight'),
    });
    const v = strengthView(base, 'kg');
    expect(v).toMatchObject({
      state: 'ready',
      level: 'Intermediate',
      ratio: '1.25 × body weight',
      next: 'Advanced at 120 kg',
    });
    expect(v?.state === 'ready' && v.thresholds.map((t) => t.reached)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it('the lift comes from the catalog id, a custom exercise’s through its catalog_id', () => {
    const own: ExerciseRow = {
      ...customExerciseRow('mine', {
        title: 'Comp bench',
        type: 'weight_reps',
        equipment: 'barbell',
        primary_muscle: 'chest',
      }),
      catalog_id: 'Barbell_Bench_Press_-_Medium_Grip',
    };
    const lib = buildLibrary(
      [cat('Barbell_Squat', 'Squat')],
      [
        own,
        customExerciseRow('other', {
          title: 'Odd',
          type: 'weight_reps',
          equipment: 'none',
          primary_muscle: 'chest',
        }),
      ],
    );
    expect(liftOf(lib.get('Barbell_Squat'))).toBe('squat');
    expect(liftOf(lib.get('mine'))).toBe('bench');
    expect(liftOf(lib.get('other'))).toBeNull();
    expect(liftOf(undefined)).toBeNull();
  });
});

describe('advanced and reports', () => {
  it('set counts per muscle, most first, untrained left out', () => {
    const rows = setCountRows([
      {
        muscle: 'triceps',
        points: [
          { start: '2026-11-30', value: 2 },
          { start: '2026-12-07', value: 1.5 },
        ],
      },
      {
        muscle: 'chest',
        points: [
          { start: '2026-11-30', value: 4 },
          { start: '2026-12-07', value: 3 },
        ],
      },
      { muscle: 'calves', points: [{ start: '2026-11-30', value: 0 }] },
    ]);
    expect(rows.map((r) => [r.label, r.text])).toEqual([
      ['Chest', '7 sets'],
      ['Triceps', '3.5 sets'],
    ]);
  });

  it('distribution keeps muscles only trained in the previous period', () => {
    const share = (sets: number) => ({ sets, volume: 0, workouts: 0, duration: 0 });
    const m = (muscle: 'chest' | 'lats', sets: number, s: number) => ({
      muscle,
      sets,
      volume_kg: 0,
      workouts: 1,
      days: 1,
      duration_s: 0,
      share: share(s),
    });
    const rows = distributionRows(
      { from: '2026-12-01', to: '2026-12-31', muscles: [m('chest', 6, 1)] },
      { from: '2026-11-01', to: '2026-11-30', muscles: [m('chest', 2, 0.5), m('lats', 2, 0.5)] },
    );
    expect(rows.map((r) => [r.muscle, r.current, r.previous])).toEqual([
      ['chest', 1, 0.5],
      ['lats', 0, 0.5],
    ]);
  });

  it('range presets end today; all starts at the first workout', () => {
    expect(rangeOf('30d', '2026-12-10', null)).toEqual({ from: '2026-11-11', to: '2026-12-10' });
    expect(rangeOf('all', '2026-12-10', '2025-03-02')).toEqual({ from: '2025-03-02', to: '2026-12-10' });
    expect(rangeOf('all', '2026-12-10', null)).toEqual({ from: '2026-12-10', to: '2026-12-10' });
  });

  it('a report link opens on a real date, never past the current period', () => {
    const today = '2026-12-10';
    expect(reportDateParam('month', undefined, today)).toBeUndefined();
    expect(reportDateParam('month', '', today)).toBeUndefined();
    expect(reportDateParam('month', '2026-11-01', today)).toBe('2026-11-01');
    expect(reportDateParam('month', '2026-12-31', today)).toBe('2026-12-31');
    expect(reportDateParam('month', '2027-01-01', today)).toBe('2026-12-01');
    expect(reportDateParam('year', '2027-06-01', today)).toBe('2026-01-01');
    expect(reportDateParam('month', '2026-02-30', today)).toBe('2026-12-01');
    expect(reportDateParam('month', '2026-13-01', today)).toBe('2026-12-01');
    expect(reportDateParam('year', 'soon', today)).toBe('2026-01-01');
    expect(isCalendarDate('2024-02-29')).toBe(true);
    expect(isCalendarDate('2025-02-29')).toBe(false);
    expect(isCalendarDate('2026-1-01')).toBe(false);
  });

  it('reports open on last month or year and step back to the first workout, never past now', () => {
    expect(defaultReportDate('month', '2026-12-10')).toBe('2026-11-01');
    expect(defaultReportDate('month', '2026-01-10')).toBe('2025-12-01');
    expect(defaultReportDate('year', '2026-12-10')).toBe('2025-01-01');
    expect(periodLabel('month', '2026-11-01')).toBe('November 2026');
    expect(periodLabel('year', '2025-01-01')).toBe('2025');
    const today = '2026-12-10';
    expect(stepReport('month', '2026-11-01', 1, today, '2026-10-05')).toBe('2026-12-01');
    expect(stepReport('month', '2026-12-01', 1, today, '2026-10-05')).toBeNull();
    expect(stepReport('month', '2026-11-01', -1, today, '2026-10-05')).toBe('2026-10-01');
    expect(stepReport('month', '2026-10-01', -1, today, '2026-10-05')).toBeNull();
    // With no workouts (or only this month's), last month is still there.
    expect(stepReport('month', '2026-12-01', -1, today, null)).toBe('2026-11-01');
    expect(stepReport('month', '2026-11-01', -1, today, null)).toBeNull();
    expect(stepReport('year', '2025-01-01', 1, today, '2024-06-01')).toBe('2026-01-01');
    expect(stepReport('year', '2025-01-01', -1, today, '2024-06-01')).toBe('2024-01-01');
  });
});

describe('switching a report between month and year', () => {
  const today = '2026-12-10';
  it('a month keeps its date; a year stands on its last day so far', () => {
    expect(reportDay('month', '2026-11-01', today)).toBe('2026-11-01');
    expect(reportDay('year', '2025-01-01', today)).toBe('2025-12-31');
    expect(reportDay('year', '2026-01-01', today)).toBe(today);
  });
  it('a link from before the first workout can step forward', () => {
    expect(stepReport('month', '2020-03-01', 1, today, '2026-10-05')).toBe('2020-04-01');
    expect(stepReport('month', '2020-03-01', -1, today, '2026-10-05')).toBeNull();
  });
});

describe('library and data', () => {
  const lib = buildLibrary(
    [
      cat('Barbell_Bench', 'Bench Press (Barbell)'),
      cat('Dumbbell_Curl', 'Curl (Dumbbell)', { equipment: 'dumbbell', primary_muscle: 'biceps' }),
      cat('Plank', 'Plank', { equipment: 'none', primary_muscle: 'abdominals', type: 'duration' }),
    ],
    [],
  );

  it('filters by search, muscle, equipment and type', () => {
    const titles = (xs: LibraryExercise[]) => xs.map((x) => x.title);
    expect(titles(filterLibrary(lib, NO_FILTER))).toEqual([
      'Bench Press (Barbell)',
      'Curl (Dumbbell)',
      'Plank',
    ]);
    expect(titles(filterLibrary(lib, { ...NO_FILTER, query: 'curl' }))).toEqual(['Curl (Dumbbell)']);
    expect(titles(filterLibrary(lib, { ...NO_FILTER, muscle: 'chest' }))).toEqual(['Bench Press (Barbell)']);
    expect(titles(filterLibrary(lib, { ...NO_FILTER, equipment: 'none' }))).toEqual(['Plank']);
    expect(titles(filterLibrary(lib, { ...NO_FILTER, type: 'duration', muscle: 'chest' }))).toEqual([]);
  });

  it('archived exercises stay known to the statistics, not to the library', () => {
    const archived: ExerciseRow = {
      ...customExerciseRow('old', {
        title: 'Old lift',
        type: 'weight_reps',
        equipment: 'barbell',
        primary_muscle: 'lats',
      }),
      archived: true,
    };
    const override: ExerciseRow = {
      ...customExerciseRow('Plank', {
        title: 'Plank',
        type: 'duration',
        equipment: 'none',
        primary_muscle: 'abdominals',
      }),
      archived: true,
    };
    expect(buildLibrary([cat('Plank', 'Plank')], [archived, override]).size).toBe(0);
    expect([
      ...buildLibrary([cat('Plank', 'Plank')], [archived, override], { archived: true }).keys(),
    ]).toEqual(['Plank', 'old']);
  });

  it('the live session joins the history', () => {
    const w = (id: string): WorkoutRow => ({
      id,
      routine_id: null,
      schedule_slot: null,
      title: id,
      notes: null,
      started_at: '2026-12-10T08:00:00.000Z',
      ended_at: null,
      local_date: '2026-12-10',
    });
    const past = { workouts: [w('a')], exercises: [], sets: [] };
    expect(localRows(past, null)).toBe(past);
    expect(
      localRows(past, { workout: w('live'), exercises: [], sets: [] }).workouts.map((x) => x.id),
    ).toEqual(['a', 'live']);
  });
});
