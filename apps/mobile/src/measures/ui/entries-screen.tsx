import {
  AppText,
  ErrorText,
  GroupedList,
  type GroupedSection,
  Loading,
  Section,
  SwipeRow,
  useAppTheme,
} from '@macrotracker/native-ui';
import { Stack, useIsFocused, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { monthLabel } from '../../history/feed';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import type { BodyMeasurementRow } from '../../workout/types';
import { useNow } from '../../workout/ui/use-now';
import { useDeleteEntry } from '../delete';
import { entryLabel } from '../label';
import { measurementsByDate, summaryLine } from '../measures';

/** Every day with measurements, by month, newest first. A row opens the day's form. */
export function EntriesScreen() {
  const { snap } = useLiveWorkout();
  const router = useRouter();
  const today = localDateOf(useNow(useIsFocused(), 60_000));
  const { remove, error } = useDeleteEntry();
  const measurements = snap?.measurements;
  const stamps = snap?.stamps.fit_body_measurements;
  const sections = useMemo(() => {
    const months = new Map<string, BodyMeasurementRow[]>();
    for (const r of measurementsByDate(measurements ?? [], stamps)) {
      const month = r.date.slice(0, 7);
      months.set(month, [...(months.get(month) ?? []), r]);
    }
    return [...months].map(([month, data]): GroupedSection<BodyMeasurementRow> => ({
      key: month,
      title: monthLabel(month),
      data,
    }));
  }, [measurements, stamps]);
  const u = snap ? { unit: snap.prefs.unit, length: snap.prefs.length } : null;
  return (
    <>
      <Stack.Screen options={{ title: 'All Entries' }} />
      {!snap?.loaded || !u ? (
        <Loading />
      ) : (
        <GroupedList
          sections={sections}
          keyOf={(r) => r.date}
          header={error ? <ErrorText>{error}</ErrorText> : null}
          empty={
            <Section>
              <View style={styles.empty}>
                <AppText>No entries yet.</AppText>
                <AppText variant="subheadline" color="secondaryLabel">
                  Each day you add measurements shows here, newest first.
                </AppText>
              </View>
            </Section>
          }
          renderRow={(r) => (
            <EntryRow
              day={entryLabel(r.date, today)}
              summary={summaryLine(r, u)}
              onPress={() => router.push({ pathname: '/measures/edit', params: { date: r.date } })}
              onDelete={() => remove(r.date)}
            />
          )}
        />
      )}
    </>
  );
}

/** Swiping it left uncovers Delete, which screen readers get as an action of the row. */
function EntryRow({
  day,
  summary,
  onPress,
  onDelete,
}: {
  day: string;
  summary: string;
  onPress: () => void;
  /** Asks, then deletes. The row closes once it's done, whatever the answer. */
  onDelete: () => Promise<unknown>;
}) {
  const { colors } = useAppTheme();
  // A new key puts a swiped row back.
  const [swipe, setSwipe] = useState(0);
  const remove = async () => {
    await onDelete();
    setSwipe((n) => n + 1);
  };
  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={[day, summary].filter(Boolean).join(', ')}
      accessibilityActions={[{ name: 'delete', label: 'Delete' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'delete') void remove();
      }}
      onAccessibilityTap={onPress}
    >
      <SwipeRow
        key={swipe}
        action="Delete"
        accessibilityLabel={`Delete ${day}`}
        onAction={() => void remove()}
      >
        <Pressable
          onPress={onPress}
          style={({ pressed }) => [styles.row, pressed ? { backgroundColor: colors.fill } : null]}
        >
          <AppText>{day}</AppText>
          <AppText variant="subheadline" color="secondaryLabel" style={styles.figures}>
            {summary}
          </AppText>
        </Pressable>
      </SwipeRow>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { padding: 16, gap: 4 },
  row: { minHeight: 52, paddingHorizontal: 16, paddingVertical: 12, gap: 2 },
  figures: { fontVariant: ['tabular-nums'] },
});
