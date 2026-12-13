import { describe, expect, it } from 'vitest';
import {
  lastCompletedWith,
  previousSets,
  type SetType,
  type StatSet,
  type StatWorkout,
} from '../src/fitness/index.js';

const set = (type: SetType, weight_kg: number | null, reps: number | null, position = 0): StatSet => ({
  type,
  position,
  weight_kg,
  reps,
  duration_s: null,
  distance_m: null,
});

/** Sets in the order given (positions follow). */
const sets = (...xs: [SetType, number | null, number | null][]) => xs.map(([t, w, r], i) => set(t, w, r, i));

function workout(
  id: string,
  started_at: string,
  exercises: Record<string, StatSet[]> | [string, StatSet[]][],
  ended_at: string | null = started_at.replace('T10', 'T11'),
): StatWorkout {
  const list = Array.isArray(exercises) ? exercises : Object.entries(exercises);
  return {
    id,
    started_at,
    ended_at,
    exercises: list.map(([exercise_id, s], position) => ({ exercise_id, position, sets: s })),
  };
}

const prev = (weight_kg: number | null, reps: number | null) => ({
  weight_kg,
  reps,
  duration_s: null,
  distance_m: null,
});

describe('previousSets', () => {
  it('takes the same set from the last completed workout with the exercise', () => {
    const history = [
      workout('a', '2026-11-01T10:00:00Z', { bench: sets(['normal', 75, 8], ['normal', 75, 7]) }),
      workout('b', '2026-11-03T10:00:00Z', { bench: sets(['normal', 80, 8], ['normal', 80, 6]) }),
      // Later than the current one: never "previous".
      workout('c', '2026-11-09T10:00:00Z', { bench: sets(['normal', 90, 1]) }),
    ];
    const current = workout('now', '2026-11-05T10:00:00Z', {
      bench: sets(['normal', 82.5, 8], ['normal', 82.5, 8], ['normal', 82.5, 8]),
    });
    expect(previousSets(current, history)).toEqual([[prev(80, 8), prev(80, 6), null]]);
  });

  it('counts positions per set type, so warm-ups line up with warm-ups', () => {
    const history = [
      workout('a', '2026-11-01T10:00:00Z', {
        squat: sets(['warmup', 20, 10], ['warmup', 60, 5], ['normal', 100, 5], ['dropset', 70, 10]),
      }),
    ];
    const current = workout('now', '2026-11-05T10:00:00Z', {
      squat: sets(
        ['warmup', 20, 10],
        ['normal', 102.5, 5],
        ['warmup', 60, 5],
        ['normal', 102.5, 5],
        ['failure', 80, 9],
      ),
    });
    expect(previousSets(current, history)).toEqual([[prev(20, 10), prev(100, 5), prev(60, 5), null, null]]);
  });

  it('looks up each exercise on its own, and skips live sessions and the workout itself', () => {
    const history = [
      workout('a', '2026-11-01T10:00:00Z', {
        bench: sets(['normal', 70, 10]),
        row: sets(['normal', 60, 10]),
      }),
      workout('b', '2026-11-02T10:00:00Z', { bench: sets(['normal', 72.5, 10]) }),
      workout('live', '2026-11-04T10:00:00Z', { bench: sets(['normal', 99, 9]) }, null),
      workout('now', '2026-11-05T10:00:00Z', { bench: sets(['normal', 1, 1]) }),
    ];
    const current = workout('now', '2026-11-05T10:00:00Z', {
      bench: sets(['normal', 75, 10]),
      row: sets(['normal', 62.5, 10]),
      curl: sets(['normal', 12, 12]),
    });
    expect(previousSets(current, history)).toEqual([[prev(72.5, 10)], [prev(60, 10)], [null]]);
  });

  it('compares start instants across offsets, and orders equal starts by id', () => {
    const history = [
      // 09:30Z: before 10:00Z although its local clock reads later.
      workout(
        'x',
        '2026-11-05T11:30:00+02:00',
        { bench: sets(['normal', 80, 5]) },
        '2026-11-05T12:30:00+02:00',
      ),
      workout('y', '2026-11-05T10:00:00Z', { bench: sets(['normal', 85, 5]) }),
      workout('z', '2026-11-05T10:00:00Z', { bench: sets(['normal', 90, 5]) }),
    ];
    const at10 = (id: string) => workout(id, '2026-11-05T10:00:00Z', { bench: sets(['normal', 0, 0]) });
    expect(previousSets(at10('a'), history)).toEqual([[prev(80, 5)]]);
    expect(previousSets(at10('yy'), history)).toEqual([[prev(85, 5)]]);
    expect(previousSets(at10('zz'), history)).toEqual([[prev(90, 5)]]);
  });

  it('treats an exercise done twice as one run of sets on both sides', () => {
    const history = [
      workout('a', '2026-11-01T10:00:00Z', [
        ['bench', sets(['normal', 80, 8])],
        ['fly', sets(['normal', 15, 12])],
        ['bench', sets(['normal', 70, 10])],
      ]),
    ];
    const current = workout('now', '2026-11-05T10:00:00Z', [
      ['bench', sets(['normal', 82.5, 8])],
      ['bench', sets(['normal', 72.5, 10], ['normal', 72.5, 10])],
    ]);
    expect(previousSets(current, history)).toEqual([[prev(80, 8)], [prev(70, 10), null]]);
  });

  it('follows positions, not array order, and carries duration and distance', () => {
    const run = { ...set('normal', null, null, 0), duration_s: 1500, distance_m: 5000 };
    const history = [workout('a', '2026-11-01T10:00:00Z', { run: [run] })];
    const current = workout('now', '2026-11-05T10:00:00Z', {
      plank: [set('normal', null, null, 1), set('warmup', null, null, 0)],
      run: [set('normal', null, null, 0)],
    });
    current.exercises[0]!.position = 5;
    // `run` (position 1) comes before `plank` (position 5).
    expect(previousSets(current, history)).toEqual([
      [{ weight_kg: null, reps: null, duration_s: 1500, distance_m: 5000 }],
      [null, null],
    ]);
  });
});

describe('lastCompletedWith', () => {
  it('is null without an earlier completed workout', () => {
    const current = { id: 'now', started_at: '2026-11-05T10:00:00Z' };
    expect(lastCompletedWith('bench', current, [])).toBeNull();
    expect(
      lastCompletedWith('bench', current, [
        workout('a', '2026-11-01T10:00:00Z', { squat: sets(['normal', 1, 1]) }),
      ]),
    ).toBeNull();
  });
});
