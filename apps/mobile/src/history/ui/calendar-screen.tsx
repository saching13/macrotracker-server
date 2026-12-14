import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body } from '../../ui';
import { useLiveWorkout } from '../../workout/provider';
import { calendarMonth, monthOf, shiftMonth } from '../calendar';
import { dayLabel, monthLabel } from '../feed';
import { MonthGrid } from './month-grid';
import { useHistory } from './use-history';
import { WorkoutCard } from './workout-card';

/** Trained days by month, shaded by how much was done, with the streak; a day opens its workouts. */
export function CalendarScreen() {
  const { snap } = useLiveWorkout();
  const data = useHistory(snap);
  const router = useRouter();
  const { colors } = useTheme();
  const [month, setMonth] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const shown = month ?? (data ? monthOf(data.today) : null);
  const cal = useMemo(
    () =>
      data && shown && snap ? calendarMonth(snap.history, data.ctx, shown, data.weekStart, data.today) : null,
    [data, shown, snap],
  );
  if (!snap?.loaded || !data || !cal || !shown) return <Loading title="Calendar" />;

  const dayCards = selected ? data.cards.filter((c) => c.local_date === selected) : [];
  const go = (n: number) => {
    setMonth(shiftMonth(shown, n));
    setSelected(null);
  };

  return (
    <StackPage title="Calendar">
      <View style={styles.streaks}>
        <Figure label="Streak" value={`${cal.streakWeeks} ${cal.streakWeeks === 1 ? 'week' : 'weeks'}`} />
        <Figure
          label="Longest"
          value={`${cal.longestStreakWeeks} ${cal.longestStreakWeeks === 1 ? 'week' : 'weeks'}`}
        />
        <Figure label="This month" value={`${cal.trainedDays} ${cal.trainedDays === 1 ? 'day' : 'days'}`} />
      </View>
      <View style={[styles.card, { backgroundColor: colors.secondaryGroupedBackground }]}>
        <View style={styles.monthRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous month"
            onPress={() => go(-1)}
            style={styles.arrow}
          >
            <Ionicons name="chevron-back" size={22} color={colors.label} />
          </Pressable>
          <Text
            accessibilityRole="header"
            style={[typography.headline, { color: colors.label, flex: 1, textAlign: 'center' }]}
          >
            {monthLabel(shown)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next month"
            onPress={() => go(1)}
            style={styles.arrow}
          >
            <Ionicons name="chevron-forward" size={22} color={colors.label} />
          </Pressable>
        </View>
        <MonthGrid
          cal={cal}
          weekStart={data.weekStart}
          selected={selected}
          onSelect={(d) => setSelected(d === selected ? null : d)}
        />
      </View>
      {selected ? (
        <View style={{ marginTop: space.l }}>
          <Text style={[typography.headline, { color: colors.label, marginBottom: space.s }]}>
            {dayLabel(selected, data.today)}
          </Text>
          {dayCards.length === 0 ? <Body secondary>No workout this day.</Body> : null}
          {dayCards.map((c) => (
            <WorkoutCard
              key={c.id}
              card={c}
              unit={snap.prefs.unit}
              today={data.today}
              onPress={() => router.push({ pathname: '/workouts/[id]', params: { id: c.id } })}
            />
          ))}
        </View>
      ) : null}
    </StackPage>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1 }} accessibilityLabel={`${label} ${value}`}>
      <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>{label}</Text>
      <Text style={[typography.headline, { color: colors.label }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  streaks: { flexDirection: 'row', gap: space.m, marginBottom: space.l },
  card: { borderRadius: radius.card, padding: space.m },
  monthRow: { flexDirection: 'row', alignItems: 'center', marginBottom: space.s },
  arrow: {
    minWidth: layout.minTouch,
    minHeight: layout.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
