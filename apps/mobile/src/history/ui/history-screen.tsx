import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, sectionHeaderLetterSpacing, space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme';
import { Body, Card, Orb } from '../../ui';
import { useLiveWorkout } from '../../workout/provider';
import { groupByWeek } from '../feed';
import { useHistory } from './use-history';
import { WorkoutCard } from './workout-card';

/**
 * The workout feed: finished workouts by week, newest first, all from the
 * phone's database (so it works offline and shows edits at once). A card
 * opens the workout; the calendar button opens the month view.
 */
export function HistoryScreen() {
  const { snap } = useLiveWorkout();
  const data = useHistory(snap);
  const router = useRouter();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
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

  const header = (
    <View style={[styles.titleRow, { paddingTop: insets.top + space.l }]}>
      <Text accessibilityRole="header" style={[typography.largeTitle, { color: colors.label, flex: 1 }]}>
        History
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Calendar"
        onPress={() => router.push('/calendar')}
        hitSlop={8}
        style={styles.icon}
      >
        <Ionicons name="calendar-outline" size={26} color={colors.label} />
      </Pressable>
    </View>
  );

  if (!snap?.loaded || !data) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.groupedBackground, paddingHorizontal: space.l }}>
        {header}
        <View style={{ alignItems: 'center', marginTop: space.xl }}>
          <Orb />
        </View>
      </View>
    );
  }

  return (
    <SectionList
      style={{ backgroundColor: colors.groupedBackground }}
      contentContainerStyle={{
        paddingHorizontal: space.l,
        paddingBottom: insets.bottom + layout.tabHeight + space.xl * 2,
      }}
      sections={sections}
      keyExtractor={(c) => c.id}
      stickySectionHeadersEnabled={false}
      initialNumToRender={8}
      ListHeaderComponent={header}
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
  titleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: space.s },
  icon: {
    minWidth: layout.minTouch,
    minHeight: layout.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: { marginTop: space.l, marginHorizontal: space.l, marginBottom: space.s },
});
