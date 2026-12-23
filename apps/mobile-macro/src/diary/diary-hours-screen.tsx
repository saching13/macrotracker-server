import { type Choice, ErrorText, HeaderActions, Page, PickerRow, Section } from '@macrotracker/native-ui';
import { useNavigation, useRouter } from 'expo-router';
import { useLayoutEffect, useState } from 'react';
import { useDiaryHours } from '../data/hooks';
import { useActions, useDataState } from '../data/provider';
import type { DiaryHours } from '../prefs/prefs';
import { DataNotice } from '../ui/data-notice';
import { hourLabel, uses24Hours } from '../ui/format';

/** The first and last hour the Diary always shows, kept on this phone. */
export function DiaryHoursScreen() {
  const ready = useDataState() === 'ready';
  const hours = useDiaryHours();
  const { setDiaryHours } = useActions();
  const router = useRouter();
  // Opened from the Diary there's no Settings under it to go back to, so it needs its own way out.
  const navigation = useNavigation();
  const [alone, setAlone] = useState(false);
  useLayoutEffect(() => setAlone(navigation.getState()?.index === 0), [navigation]);
  const [error, setError] = useState<string | null>(null);
  const h24 = uses24Hours();

  const last = Math.min(hours.to, 23);
  const save = (next: DiaryHours) => {
    setError(null);
    setDiaryHours(next).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  // Only hours that leave the last after the first can be chosen.
  const choices = (from: number, to: number): Choice<string>[] =>
    Array.from({ length: to - from + 1 }, (_, i) => ({
      value: String(from + i),
      label: hourLabel(from + i, h24),
    }));

  return (
    <>
      {alone ? (
        <HeaderActions
          actions={[
            {
              icon: 'close',
              label: 'Close',
              onPress: () => (router.canGoBack() ? router.back() : router.replace('/diary')),
            },
          ]}
        />
      ) : null}
      {ready ? (
        <Page>
          <Section footer="Food logged outside these hours still shows: the day stretches to include it.">
            <PickerRow
              title="First Hour"
              value={String(hours.from)}
              choices={choices(0, last - 1)}
              onChange={(v) => save({ from: Number(v), to: last })}
              testID="first-hour"
            />
            <PickerRow
              title="Last Hour"
              value={String(last)}
              choices={choices(hours.from + 1, 23)}
              onChange={(v) => save({ from: hours.from, to: Number(v) })}
              testID="last-hour"
            />
          </Section>
          <ErrorText>{error}</ErrorText>
        </Page>
      ) : (
        <DataNotice />
      )}
    </>
  );
}
