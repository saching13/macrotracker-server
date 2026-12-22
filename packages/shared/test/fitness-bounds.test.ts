import { describe, expect, it } from 'vitest';
import {
  MAX_BUCKET_SPAN_DAYS,
  MAX_BUCKETS,
  boundedBucketRange,
  bucketEnd,
  bucketStarts,
  chronological,
  dataRange,
  distributionQuery,
  muscleDistribution,
  muscleSetsQuery,
  nextBucketStart,
  overviewQuery,
  personalRecords,
  previousRange,
  recordBests,
  recoveryQuery,
  reportQuery,
  reportRange,
  statsContext,
  statsOverview,
  trendQuery,
  type ExerciseInfo,
  type LoggedWorkout,
  type SetType,
} from '../src/fitness/index.js';

describe('date bounds', () => {
  it('stops at year 9999 instead of looping', () => {
    expect(bucketStarts('9998-11-01', '9998-12-31', 'month', 'mon')).toEqual(['9998-11-01', '9998-12-01']);
    expect(bucketStarts('9998-01-01', '9999-12-31', 'year', 'mon')).toEqual(['9998-01-01', '9999-01-01']);
    expect(bucketStarts('9999-11-01', '9999-12-31', 'month', 'mon')).toEqual(['9999-11-01', '9999-12-01']);
    expect(() => nextBucketStart('9999-01-01', 'year')).toThrow(RangeError);
    expect(() => nextBucketStart('9999-12-01', 'month')).toThrow(RangeError);
    expect(bucketEnd('9998-01-01', 'year')).toBe('9998-12-31');
  });

  it('never makes more than MAX_BUCKETS', () => {
    expect(() => bucketStarts('1900-01-01', '9998-12-31', 'week', 'mon')).toThrow(RangeError);
    expect(bucketStarts('1900-01-01', '9998-12-31', 'year', 'mon')).toHaveLength(8099);
    expect(MAX_BUCKETS).toBeGreaterThan(8099);
  });

  it('reports and comparison periods stay four-digit at the bounds', () => {
    expect(reportRange('year', '9998-06-01')).toEqual({
      current: { from: '9998-01-01', to: '9998-12-31' },
      previous: { from: '9997-01-01', to: '9997-12-31' },
    });
    expect(reportRange('month', '1900-01-15').previous).toEqual({ from: '1899-12-01', to: '1899-12-31' });
    expect(previousRange({ from: '1900-01-01', to: '1999-12-31' }).from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('the query schemas reject dates outside 1900–9998 (a 400)', () => {
    const bad = ['9999-12-31', '0000-01-01', '1899-12-31', '10000-01-01'];
    for (const d of bad) {
      expect(trendQuery.safeParse({ metric: 'volume', bucket: 'year', to: d }).success, d).toBe(false);
      expect(overviewQuery.safeParse({ today: d }).success, d).toBe(false);
      expect(reportQuery.safeParse({ period: 'year', date: d }).success, d).toBe(false);
      expect(muscleSetsQuery.safeParse({ bucket: 'month', from: d }).success, d).toBe(false);
    }
    expect(trendQuery.safeParse({ metric: 'volume', bucket: 'year', to: '9998-12-31' }).success).toBe(true);
    expect(overviewQuery.safeParse({ today: '1900-01-01' }).success).toBe(true);
    expect(recoveryQuery.safeParse({ now: '9999-12-31T23:00:00Z' }).success).toBe(false);
    expect(recoveryQuery.safeParse({ now: '0000-01-01T00:00:00Z' }).success).toBe(false);
    expect(recoveryQuery.safeParse({ now: 'yesterday' }).success).toBe(false);
    expect(recoveryQuery.safeParse({ now: '2026-12-13T20:00:00+01:00' }).success).toBe(true);
  });

  it('caps the span per bucket', () => {
    const ok = (bucket: string, from: string, to: string) =>
      trendQuery.safeParse({ metric: 'volume', bucket, from, to }).success &&
      muscleSetsQuery.safeParse({ bucket, from, to }).success;
    expect(ok('week', '2016-12-14', '2026-12-13')).toBe(true); // 10 years of weeks
    expect(ok('week', '2010-01-01', '2026-12-13')).toBe(false);
    expect(ok('month', '1980-01-01', '2026-12-13')).toBe(true);
    expect(ok('month', '1900-01-01', '2026-12-13')).toBe(false);
    expect(ok('year', '1900-01-01', '2026-12-13')).toBe(true);
    expect(ok('year', '1900-01-01', '9998-12-31')).toBe(false);
    expect(distributionQuery.safeParse({ from: '1950-01-01', to: '2026-12-13' }).success).toBe(true);
    expect(distributionQuery.safeParse({ from: '1900-01-01', to: '9998-12-31' }).success).toBe(false);
  });

  it('cuts a range from the data to the bucket span, keeping the given side', () => {
    const span = MAX_BUCKET_SPAN_DAYS.week;
    expect(boundedBucketRange({ from: '2000-01-01', to: '2026-12-13' }, 'week', 'to')).toEqual({
      from: '2016-12-13',
      to: '2026-12-13',
    });
    expect(boundedBucketRange({ from: '2000-01-01', to: '2026-12-13' }, 'week', 'from')).toEqual({
      from: '2000-01-01',
      to: '2009-12-31',
    });
    const r = boundedBucketRange({ from: '0001-01-01', to: '9999-12-31' }, 'year', 'to');
    expect(r.to).toBe('9998-12-31');
    expect(bucketStarts(r.from, r.to, 'year', 'mon').length).toBeLessThanOrEqual(201);
    expect(span).toBe(3653);
    expect(boundedBucketRange({ from: '2026-01-01', to: '2026-02-01' }, 'month', 'from')).toEqual({
      from: '2026-01-01',
      to: '2026-02-01',
    });
  });
});

const info = (type: ExerciseInfo['type']): ExerciseInfo => ({
  title: type,
  type,
  primary_muscle: 'chest',
  secondary_muscles: [],
});

function logged(id: string, date: string, exercises: [string, [SetType, number | null, number | null][]][]) {
  return {
    id,
    title: id,
    started_at: `${date}T17:00:00Z`,
    ended_at: `${date}T18:00:00Z`,
    local_date: date,
    exercises: exercises.map(([exercise_id, sets], position) => ({
      exercise_id,
      title: exercise_id,
      position,
      sets: sets.map(([type, weight_kg, reps], i) => ({
        id: `${id}-${position}-${i}`,
        position: i,
        type,
        weight_kg,
        reps,
        duration_s: reps === null ? weight_kg : null,
        distance_m: null,
      })),
    })),
  } satisfies LoggedWorkout;
}

describe('dataRange', () => {
  it('falls back to the given side when there are no workouts', () => {
    expect(dataRange([], { from: '2026-01-01' })).toEqual({ from: '2026-01-01', to: '2026-01-01' });
    expect(dataRange([], { to: '2026-03-01' })).toEqual({ from: '2026-03-01', to: '2026-03-01' });
    expect(dataRange([], {})).toBeNull();
    const ws = [logged('a', '2026-02-01', [])];
    expect(dataRange(ws, { from: '2026-01-01' })).toEqual({ from: '2026-01-01', to: '2026-02-01' });
  });
});

describe('muscleDistribution', () => {
  it('counts the days a muscle was trained: two workouts on one day are one, warm-ups are none', () => {
    const ctx = statsContext({ exercises: { bench: info('weight_reps') } });
    const workouts = [
      logged('a', '2026-12-01', [['bench', [['normal', 60, 10]]]]),
      logged('b', '2026-12-01', [['bench', [['normal', 60, 10]]]]),
      logged('c', '2026-12-03', [['bench', [['normal', 60, 10]]]]),
      logged('d', '2026-12-04', [['bench', [['warmup', 20, 10]]]]),
    ];
    const { muscles } = muscleDistribution(workouts, ctx, { from: '2026-12-01', to: '2026-12-07' });
    expect(muscles.find((m) => m.muscle === 'chest')).toMatchObject({
      workouts: 3,
      days: 2,
    });
  });
});

describe('statsOverview', () => {
  it('counts nothing dated after today', () => {
    const ctx = statsContext({ exercises: { bench: info('weight_reps') } });
    const ws = [
      logged('past', '2026-12-01', [['bench', [['normal', 100, 5]]]]),
      logged('today', '2026-12-13', [['bench', [['normal', 100, 5]]]]),
      logged('future', '2026-12-20', [['bench', [['normal', 100, 5]]]]),
    ];
    const o = statsOverview(ws, ctx, '2026-12-13');
    expect(o.total_workouts).toBe(2);
    expect(o.lifetime.workouts).toBe(2);
    expect(o.lifetime.volume_kg).toBe(1000);
    expect(o).toEqual(statsOverview(ws.slice(0, 2), ctx, '2026-12-13'));
  });
});

/** A small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('recordBests seeding personalRecords', () => {
  const exercises = {
    bench: info('weight_reps'),
    pullup: info('bodyweight_reps'),
    dip: info('bodyweight_assisted_reps'),
    plank: info('duration'),
  };
  const ids = [...Object.keys(exercises), 'gone']; // `gone` isn't in the library

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('judges any window as the full history does (seed %i)', (seed) => {
    const r = rng(seed);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
    const ws: LoggedWorkout[] = [];
    for (let i = 0; i < 60; i++) {
      const date = `2026-${String(1 + Math.floor(i / 6)).padStart(2, '0')}-${String(1 + (i % 6) * 4).padStart(2, '0')}`;
      const n = 1 + Math.floor(r() * 3);
      ws.push(
        logged(
          `w${String(i).padStart(3, '0')}`,
          date,
          Array.from({ length: n }, () => [
            pick(ids),
            Array.from({ length: 1 + Math.floor(r() * 4) }, () => [
              pick(['normal', 'normal', 'warmup', 'failure'] as const),
              r() < 0.1 ? null : Math.round(r() * 2000) / 10,
              r() < 0.15 ? null : Math.floor(r() * 16),
            ]),
          ]),
        ),
      );
    }
    const ctx = statsContext({
      exercises,
      body_weights: [
        { date: '2026-02-10', weight_kg: 80.3 },
        { date: '2026-05-01', weight_kg: 78.1 },
        { date: '2026-05-01', weight_kg: 78.4 },
      ],
    });
    const full = personalRecords(ws, ctx);
    const sorted = chronological(ws);
    for (const cut of [0, 1, 10, 31, 59]) {
      const window = sorted.slice(cut, cut + 1 + Math.floor(r() * 10));
      const seeded = personalRecords(window, ctx, recordBests(sorted.slice(0, cut), ctx));
      for (const w of window) expect(seeded.get(w.id), `${w.id} cut ${cut}`).toEqual(full.get(w.id));
    }
  });
});
