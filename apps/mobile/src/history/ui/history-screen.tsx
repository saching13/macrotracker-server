import { AppText, ErrorText, GroupedList, Loading, Section } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLiveWorkout } from '../../workout/provider';
import { useDeleteWorkout } from '../delete';
import { groupByWeek } from '../feed';
import { useHistory } from './use-history';
import { WorkoutRow } from './workout-row';

/**
 * Finished workouts by week, newest first, all from the phone's database (so
 * it works offline and shows edits at once). A row opens its workout; the
 * calendar button in the navigation bar opens the month view.
 */
export function HistoryScreen() {
  const { snap } = useLiveWorkout();
  const data = useHistory(snap);
  const router = useRouter();
  const { remove, error } = useDeleteWorkout();
  const sections = useMemo(
    () =>
      data
        ? groupByWeek(data.cards, data.weekStart, data.today).map((w) => ({
            key: w.start,
            title: w.label,
            data: w.cards,
          }))
        : [],
    [data],
  );
  if (!snap?.loaded || !data) return <Loading />;
  return (
    <GroupedList
      sections={sections}
      keyOf={(c) => c.id}
      header={error ? <ErrorText>{error}</ErrorText> : null}
      empty={
        <Section>
          <View style={styles.empty}>
            <AppText>No workouts yet.</AppText>
            <AppText variant="subheadline" color="secondaryLabel">
              Finished workouts show here, newest first. Workouts logged on the web sync here too.
            </AppText>
          </View>
        </Section>
      }
      renderRow={(c) => (
        <WorkoutRow
          card={c}
          unit={snap.prefs.unit}
          today={data.today}
          onPress={() => router.push({ pathname: '/workouts/[id]', params: { id: c.id } })}
          onDelete={() => remove(c.id)}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  empty: { padding: 16, gap: 4 },
});
