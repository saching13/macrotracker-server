import { AppText, Icon, RowContent, Section, rowLabel, useAppTheme } from '@macrotracker/native-ui';
import { engine } from '@macrotracker/shared';
import { StyleSheet, View } from 'react-native';
import { weekdayName } from '../ui/format';
import { useMacroColors } from '../ui/macro-colors';
import type { DayMarks } from './week';

const weekday = (date: string) => weekdayName(engine.weekdayOf(engine.toDay(date)));

/** Which of the last seven days have food logged, and which a weigh-in. */
export function LastSeven({ days }: { days: readonly DayMarks[] }) {
  return (
    <Section title="Last 7 Days">
      <Marks title="Food Logged" days={days.map((d) => ({ date: d.date, on: d.food }))} />
      <Marks title="Weigh-Ins" days={days.map((d) => ({ date: d.date, on: d.weight }))} />
    </Section>
  );
}

/** A mark a day: a filled circle with a check, or an empty ring. One element for screen readers. */
function Marks({ title, days }: { title: string; days: readonly { date: string; on: boolean }[] }) {
  const { colors } = useAppTheme();
  const { calories } = useMacroColors();
  const on = days.filter((d) => d.on);
  const count = `${on.length} of ${days.length}`;
  // With all of them there's nothing to tell apart.
  const names = on.length < days.length ? on.map((d) => weekday(d.date).slice(0, 3)).join(', ') : '';
  return (
    <View accessible accessibilityLabel={rowLabel(title, count, names)}>
      <RowContent title={title} value={count} />
      <View style={styles.marks} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {days.map((d) => (
          <View key={d.date} style={styles.day}>
            <View
              testID={d.on ? 'mark-yes' : 'mark-no'}
              style={[
                styles.mark,
                d.on
                  ? { backgroundColor: calories.fill }
                  : { borderWidth: 2, borderColor: colors.tertiaryLabel },
              ]}
            >
              {d.on ? <Icon name="check" size={14} color={calories.onFill} /> : null}
            </View>
            <AppText variant="caption" color="secondaryLabel" maxFontSizeMultiplier={1.6}>
              {weekday(d.date).slice(0, 1)}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  marks: { flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 12 },
  day: { flex: 1, alignItems: 'center', gap: 4 },
  mark: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
});
