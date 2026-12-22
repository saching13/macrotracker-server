import { sectionHeaderLetterSpacing, space, typography } from '@macrotracker/design-tokens';
import { usePageBottomInset } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { SectionList, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { Body, Card, Orb, Screen } from '../../ui';
import { useLiveWorkout } from '../../workout/provider';
import { groupByWeek } from '../feed';
import { useHistory } from './use-history';
import { WorkoutCard } from './workout-card';

/**
 * The workout feed: finished workouts by week, newest first, all from the
 * phone's database (so it works offline and shows edits at once). A card
 * opens the workout; the calendar button in the navigation bar opens the month view.
 */
export function HistoryScreen() {
  const { snap } = useLiveWorkout();
  const data = useHistory(snap);
  const router = useRouter();
  const { colors } = useTheme();
  const bottom = usePageBottomInset();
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
  const unit = snap?.prefs.unit ?? 'kg';

  if (!snap?.loaded || !data) {
    return (
      <Screen>
        <View style={{ alignItems: 'center', marginTop: space.xl }}>
          <Orb />
        </View>
      </Screen>
    );
  }

  return (
    <SectionList
      style={{ backgroundColor: colors.groupedBackground }}
      contentContainerStyle={{
        paddingHorizontal: space.l,
        paddingBottom: bottom + space.xl * 2,
      }}
      contentInsetAdjustmentBehavior="automatic"
      sections={sections}
      keyExtractor={(c) => c.id}
      stickySectionHeadersEnabled={false}
      initialNumToRender={8}
      ListEmptyComponent={
        <Card>
          <View style={{ padding: space.l, gap: space.s }}>
            <Body>No workouts yet.</Body>
            <Body secondary>
              Finished workouts show here, newest first. Workouts logged on the web sync here too.
            </Body>
          </View>
        </Card>
      }
      renderSectionHeader={({ section }) => (
        <Text
          style={[
            typography.footnote,
            styles.section,
            { color: colors.secondaryLabel, letterSpacing: sectionHeaderLetterSpacing },
          ]}
        >
          {section.title.toUpperCase()}
        </Text>
      )}
      renderItem={({ item }) => (
        <WorkoutCard
          card={item}
          unit={unit}
          today={data.today}
          onPress={() => router.push({ pathname: '/workouts/[id]', params: { id: item.id } })}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space.l, marginHorizontal: space.l, marginBottom: space.s },
});
