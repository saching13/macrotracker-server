import { ListRow, Loading, Page, PickerRow, Section, Segmented } from '@macrotracker/native-ui';
import { DRAWN } from '@macrotracker/shared';
import { Stack, useIsFocused } from 'expo-router';
import { useMemo, useState } from 'react';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { useNow } from '../../workout/ui/use-now';
import { firstWorkoutDate, muscleSetTotals, recovery, trainedDays } from '../compute';
import { useStatsData } from '../use-stats';
import {
  BODY_MODES,
  type BodyMode,
  MUSCLE_RANGES,
  MUSCLE_RANGE_LABEL,
  MUSCLE_RANGE_PHRASE,
  type MuscleRangeKey,
  enumLabel,
  muscleRangeOf,
  muscleRows,
  overAWeek,
  rangeFrequencyShades,
  rangeVolumeShades,
  recoveryShades,
} from '../view';
import { BodyGraph } from './parts';

const MODES = BODY_MODES.map((value) => ({ value, label: enumLabel(value) }));
const RANGE_CHOICES = MUSCLE_RANGES.map((value) => ({ value, label: MUSCLE_RANGE_LABEL[value] }));

/** What each muscle got over a range, or how recovered it is now: on the body, then as a list. */
export function MusclesScreen() {
  const { snap } = useLiveWorkout();
  const focused = useIsFocused();
  const data = useStatsData(snap, focused);
  const nowMs = useNow(focused, 60_000);
  const today = localDateOf(nowMs);
  const nowIso = new Date(Math.floor(nowMs / 60_000) * 60_000).toISOString();
  const [mode, setMode] = useState<BodyMode>('volume');
  const [key, setKey] = useState<MuscleRangeKey>('7d');

  const range = useMemo(
    () => (data ? muscleRangeOf(key, today, firstWorkoutDate(data)) : null),
    [data, key, today],
  );
  // Only recovery follows the clock.
  const now = mode === 'recovery' ? nowIso : null;
  const shades = useMemo(() => {
    if (!data || !range) return null;
    if (now !== null) return recoveryShades(recovery(data, now));
    return mode === 'volume'
      ? rangeVolumeShades(muscleSetTotals(data, range))
      : rangeFrequencyShades(trainedDays(data, range), range);
  }, [data, mode, range, now]);

  const title = <Stack.Screen options={{ title: 'Muscles' }} />;
  if (!shades || !range) {
    return (
      <>
        {title}
        <Loading />
      </>
    );
  }

  const phrase = MUSCLE_RANGE_PHRASE[key];
  const average = overAWeek(range);
  const text: Record<BodyMode, { empty: string; none: string; footer: string }> = {
    volume: {
      empty: `No sets ${phrase}.`,
      none: '0 sets',
      footer: 'A set counts 1 for its main muscle and ½ for each secondary one. Warm-ups don’t count.',
    },
    frequency: {
      empty: `No training days ${phrase}.`,
      none: average ? '0 days a week' : '0 days',
      footer: average
        ? 'The average number of days a week each muscle was trained. Warm-ups don’t count.'
        : 'Days each muscle was trained. Warm-ups don’t count.',
    },
    recovery: {
      empty: 'Every muscle is fresh.',
      none: 'Fresh, 100%',
      footer: 'An estimate from the last 7 days’ sets.',
    },
  };
  const { empty, none, footer } = text[mode];
  return (
    <>
      {title}
      <Page>
        <Segmented name="Show" options={MODES} value={mode} onChange={setMode} />
        <Section>
          {mode === 'recovery' ? null : (
            <PickerRow title="Range" value={key} choices={RANGE_CHOICES} onChange={setKey} />
          )}
          <BodyGraph shades={shades} empty={empty} />
        </Section>
        {shades.length > 0 ? (
          <Section title="All Muscles" footer={footer}>
            {muscleRows(shades, none).map((r) => (
              <ListRow
                key={r.muscle}
                title={r.label}
                subtitle={
                  DRAWN.front.has(r.muscle) || DRAWN.back.has(r.muscle) ? undefined : 'Not on the figure'
                }
                value={r.text}
              />
            ))}
          </Section>
        ) : null}
      </Page>
    </>
  );
}
