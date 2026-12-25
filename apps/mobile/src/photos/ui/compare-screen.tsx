import { Compare } from '@macrotracker/mobile-photos';
import { Stack } from 'expo-router';
import { useMemo } from 'react';
import { formatValue, measurementsByDate } from '../../measures/measures';
import { type LiveSnapshot, localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { moduleOn } from '../../workout/types';

/** Two photos compared, each with that day's body fat. */
export function CompareScreen({ before, after }: { before?: string; after?: string }) {
  const { snap } = useLiveWorkout();
  const loaded = snap?.loaded ? snap : null;
  const bodyFat = useBodyFat(loaded);
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Compare',
          // Dragging the slider right would go back; a swipe from the edge still does.
          fullScreenGestureEnabled: false,
        }}
      />
      <Compare
        rows={loaded?.photos ?? null}
        today={localDateOf(Date.now())}
        before={before}
        after={after}
        caption={(row) => bodyFat.get(row.date) ?? null}
      />
    </>
  );
}

/** "18.5% body fat" by date; empty while the `body` module is off. */
function useBodyFat(snap: LiveSnapshot | null): ReadonlyMap<string, string> {
  const { measurements, stamps, prefs } = snap ?? {};
  return useMemo(() => {
    if (!measurements || !prefs || !moduleOn(prefs, 'body')) return new Map<string, string>();
    return new Map(
      measurementsByDate(measurements, stamps?.fit_body_measurements).flatMap((m) =>
        m.bf_percent === null
          ? []
          : [[m.date, `${formatValue('percent', m.bf_percent, prefs)} body fat`] as const],
      ),
    );
  }, [measurements, stamps, prefs]);
}
