import { AppText, Icon, SwipeRow, useAppTheme } from '@macrotracker/native-ui';
import type { WeightUnit } from '@macrotracker/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { clock } from '../../workout/fields';
import { volumeLabel } from '../../workout/ui/summary';
import { type FeedCard, dayLabel } from '../feed';

/**
 * A finished workout in a list: its name and records, day, duration and
 * volume, and its exercises. Swiping it left uncovers Delete, which screen
 * readers get as an action of the row.
 */
export function WorkoutRow({
  card,
  unit,
  today,
  onPress,
  onDelete,
}: {
  card: FeedCard;
  unit: WeightUnit;
  today: string;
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
  const facts = [dayLabel(card.local_date, today), clock(card.duration_s), volumeLabel(card.volume_kg, unit)];
  const records = card.prs === 1 ? '1 personal record' : `${card.prs} personal records`;
  const exercises = card.exercises.map((e) => e.title).join(', ');
  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={[card.title, ...facts, card.prs > 0 ? records : '', exercises]
        .filter(Boolean)
        .join(', ')}
      accessibilityActions={[{ name: 'delete', label: 'Delete' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'delete') void remove();
      }}
      onAccessibilityTap={onPress}
    >
      <SwipeRow
        key={swipe}
        action="Delete"
        accessibilityLabel={`Delete ${card.title}`}
        onAction={() => void remove()}
      >
        <Pressable
          onPress={onPress}
          style={({ pressed }) => [styles.row, pressed ? { backgroundColor: colors.fill } : null]}
        >
          <View style={styles.top}>
            <AppText variant="headline" style={styles.title}>
              {card.title}
            </AppText>
            {card.prs > 0 ? (
              <View style={styles.records}>
                <Icon name="trophy" size={15} color={colors.yellow} />
                <AppText variant="subheadline" color="secondaryLabel" style={styles.figures}>
                  {card.prs}
                </AppText>
              </View>
            ) : null}
          </View>
          <AppText variant="subheadline" color="secondaryLabel" style={styles.figures}>
            {facts.join(' · ')}
          </AppText>
          {exercises ? (
            <AppText variant="footnote" color="secondaryLabel" numberOfLines={2}>
              {exercises}
            </AppText>
          ) : null}
        </Pressable>
      </SwipeRow>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16, paddingVertical: 12, gap: 2 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1 },
  records: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  figures: { fontVariant: ['tabular-nums'] },
});
