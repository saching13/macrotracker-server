import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, space, typography } from '@macrotracker/design-tokens';
import type { WeightUnit } from '@macrotracker/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { clock } from '../../workout/fields';
import { volumeLabel } from '../../workout/ui/summary';
import { type FeedCard, dayLabel } from '../feed';

const SHOWN_EXERCISES = 4;

/** A finished workout in the feed: title, day, duration, volume, sets, records and its exercises. */
export function WorkoutCard({
  card,
  unit,
  today,
  onPress,
}: {
  card: FeedCard;
  unit: WeightUnit;
  today: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const stat = (label: string, value: string) => (
    <View style={styles.stat}>
      <Text style={[typography.caption, { color: colors.secondaryLabel }]}>{label}</Text>
      <Text style={[typography.body, { color: colors.label, fontVariant: ['tabular-nums'] }]}>{value}</Text>
    </View>
  );
  const more = card.exercises.length - SHOWN_EXERCISES;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.title}, ${dayLabel(card.local_date, today)}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: colors.secondaryGroupedBackground, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[typography.headline, { color: colors.label }]} numberOfLines={1}>
            {card.title}
          </Text>
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
            {dayLabel(card.local_date, today)}
          </Text>
        </View>
        {card.prs > 0 ? (
          <View
            style={[styles.prs, { backgroundColor: colors.fat }]}
            accessibilityLabel={card.prs === 1 ? '1 personal record' : `${card.prs} personal records`}
          >
            <Ionicons name="trophy" size={12} color="#000" />
            <Text style={[typography.caption, { color: '#000', fontWeight: '700' }]}>{card.prs}</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.stats}>
        {stat('Duration', clock(card.duration_s))}
        {stat('Volume', volumeLabel(card.volume_kg, unit))}
        {stat('Sets', String(card.sets))}
      </View>
      {card.exercises.slice(0, SHOWN_EXERCISES).map((e, i) => (
        <Text key={i} style={[typography.footnote, { color: colors.secondaryLabel }]} numberOfLines={1}>
          {e.sets} × {e.title}
        </Text>
      ))}
      {more > 0 ? (
        <Text style={[typography.footnote, { color: colors.tertiaryLabel }]}>
          and {more} more {more === 1 ? 'exercise' : 'exercises'}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.card,
    padding: space.l,
    gap: space.xs,
    marginBottom: space.m,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: space.s },
  stats: { flexDirection: 'row', gap: space.m, marginVertical: space.s },
  stat: { flex: 1 },
  prs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: space.s,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
});
