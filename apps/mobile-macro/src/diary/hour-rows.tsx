import { AppText, Icon, SwipeRow, useAppTheme, useLargeText } from '@macrotracker/native-ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { DiaryEntry } from '../data/types';
import type { Energy } from '../ui/energy';
import { entryAmount, hourLabel, minuteLabel, timeLabel } from '../ui/format';
import type { TimelineHour } from './timeline';

/** One hour of the diary: its +, its calories, and what was eaten in it. */
export function HourRows({
  row: { hour, entries, kcal },
  isNow,
  energy,
  h24,
  onAdd,
  onOpen,
  onDelete,
}: {
  row: TimelineHour;
  isNow: boolean;
  energy: Energy;
  /** Whether the phone's clock goes to 24. */
  h24: boolean;
  onAdd: (hour: number) => void;
  onOpen: (entry: DiaryEntry) => void;
  /** Whether it's gone; the row closes if not. */
  onDelete: (entry: DiaryEntry) => Promise<boolean>;
}) {
  const { colors } = useAppTheme();
  const stacked = useLargeText();
  const label = hourLabel(hour, h24);
  const total = entries.length > 0 ? `${energy.format(kcal)} ${energy.unit}` : null;
  return (
    <>
      <View style={styles.hour}>
        <View
          testID={`hour-${hour}`}
          accessible
          accessibilityRole="header"
          accessibilityLabel={[label, isNow ? 'now' : '', total].filter(Boolean).join(', ')}
          style={stacked ? styles.hourStacked : styles.hourText}
        >
          <View style={[styles.time, stacked ? null : styles.timeColumn]}>
            <AppText
              variant="subheadline"
              color={isNow ? 'tintText' : total ? 'label' : 'secondaryLabel'}
              style={[styles.digits, isNow || total ? styles.strong : null]}
            >
              {label}
            </AppText>
            {isNow ? <View testID="now" style={[styles.now, { backgroundColor: colors.tintText }]} /> : null}
          </View>
          {total ? (
            <AppText variant="subheadline" color="secondaryLabel" style={styles.digits}>
              {total}
            </AppText>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Add food at ${label}`}
          onPress={() => onAdd(hour)}
          style={({ pressed }) => [styles.add, pressed ? styles.pressed : null]}
        >
          <Icon name="add" size={20} color={colors.tintText} />
        </Pressable>
      </View>
      {entries.map((e) => (
        <EntryRow key={e.id} entry={e} energy={energy} h24={h24} onOpen={onOpen} onDelete={onDelete} />
      ))}
    </>
  );
}

function EntryRow({
  entry,
  energy,
  h24,
  onOpen,
  onDelete,
}: {
  entry: DiaryEntry;
  energy: Energy;
  h24: boolean;
  onOpen: (entry: DiaryEntry) => void;
  onDelete: (entry: DiaryEntry) => Promise<boolean>;
}) {
  const { colors } = useAppTheme();
  const stacked = useLargeText();
  // A new key puts a swiped row back.
  const [swipe, setSwipe] = useState(0);
  const remove = async () => {
    if (!(await onDelete(entry))) setSwipe((n) => n + 1);
  };
  const amount = entryAmount(entry);
  const kcal = energy.format(entry.kcal);
  return (
    <View
      testID={`entry-${entry.id}`}
      accessible
      accessibilityRole="button"
      accessibilityLabel={[entry.name, amount, timeLabel(entry.time, h24), `${kcal} ${energy.unit}`]
        .filter(Boolean)
        .join(', ')}
      accessibilityActions={[{ name: 'delete', label: 'Delete' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'delete') void remove();
      }}
      onAccessibilityTap={() => onOpen(entry)}
    >
      <SwipeRow
        key={swipe}
        action="Delete"
        accessibilityLabel={`Delete ${entry.name}`}
        onAction={() => void remove()}
      >
        <Pressable
          onPress={() => onOpen(entry)}
          style={({ pressed }) => (pressed ? { backgroundColor: colors.fill } : null)}
        >
          <View
            style={[
              styles.entry,
              stacked ? styles.entryStacked : null,
              { marginLeft: stacked ? 16 : INDENT, borderTopColor: colors.separator },
            ]}
          >
            <View style={stacked ? null : styles.grow}>
              <AppText>{entry.name}</AppText>
              <AppText variant="subheadline" color="secondaryLabel" style={styles.digits}>
                {[amount, minuteLabel(entry.time, h24)].filter(Boolean).join(' · ')}
              </AppText>
            </View>
            <AppText color="secondaryLabel" style={styles.digits}>
              {kcal}
            </AppText>
          </View>
        </Pressable>
      </SwipeRow>
    </View>
  );
}

/** Where the foods start, past the hours' column. */
const INDENT = 78;

const styles = StyleSheet.create({
  hour: { flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingLeft: 16, paddingRight: 6 },
  hourText: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  hourStacked: { flex: 1, paddingVertical: 8 },
  time: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  timeColumn: { minWidth: INDENT - 16, paddingRight: 4 },
  now: { width: 6, height: 6, borderRadius: 3 },
  strong: { fontWeight: '600' },
  digits: { fontVariant: ['tabular-nums'] },
  add: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingVertical: 8,
    paddingRight: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  entryStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 2 },
  grow: { flex: 1 },
});
