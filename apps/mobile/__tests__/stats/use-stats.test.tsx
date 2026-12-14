import { renderHook } from '@testing-library/react-native';
import { workoutHref } from '../../src/stats/ui/open-workout';
import { useStatsData } from '../../src/stats/use-stats';
import type { LiveSnapshot } from '../../src/workout/live';

// The link helper's hook reads the live workout; only the pure part is tested here.
jest.mock('../../src/workout/provider', () => ({ useLiveWorkout: () => ({ live: null, snap: null }) }));

/** Just what `useStatsData` reads: an account's (empty) history. */
const snapOf = (loaded: boolean): LiveSnapshot =>
  ({
    loaded,
    session: null,
    past: { workouts: [], exercises: [], sets: [] },
    exercises: new Map(),
    schedule: null,
  }) as unknown as LiveSnapshot;

describe('useStatsData', () => {
  type Props = { snap: LiveSnapshot | null; active: boolean };
  const hook = (initial: Props) =>
    renderHook(({ snap, active }: Props) => useStatsData(snap, active), { initialProps: initial });

  it('keeps the last data only while the screen is unfocused', async () => {
    const a = snapOf(true);
    const { result, rerender } = await hook({ snap: a, active: true });
    const first = result.current;
    expect(first).not.toBeNull();
    // Unfocused: a new snapshot doesn't recompute, the last data stays.
    await rerender({ snap: snapOf(true), active: false });
    expect(result.current).toBe(first);
    // Focused again: fresh data for the new snapshot.
    await rerender({ snap: snapOf(true), active: true });
    expect(result.current).not.toBeNull();
    expect(result.current).not.toBe(first);
  });

  it('drops the cache when the snapshot is gone or not loaded (an account switch)', async () => {
    const { result, rerender } = await hook({ snap: snapOf(true), active: true });
    expect(result.current).not.toBeNull();
    await rerender({ snap: null, active: true });
    expect(result.current).toBeNull();
    await rerender({ snap: snapOf(true), active: true });
    expect(result.current).not.toBeNull();
    await rerender({ snap: snapOf(false), active: true });
    expect(result.current).toBeNull();
    // Nor does an unfocused tab bring the old account's data back.
    await rerender({ snap: snapOf(false), active: false });
    expect(result.current).toBeNull();
    await rerender({ snap: snapOf(true), active: false });
    expect(result.current).toBeNull();
  });
});

describe('workoutHref', () => {
  it('opens the live session on the workout screen, any other workout its detail', () => {
    expect(workoutHref('live', 'live')).toBe('/workout');
    expect(workoutHref('w1', 'live')).toEqual({ pathname: '/workouts/[id]', params: { id: 'w1' } });
    expect(workoutHref('w1', null)).toEqual({ pathname: '/workouts/[id]', params: { id: 'w1' } });
  });
});
