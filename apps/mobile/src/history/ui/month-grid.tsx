import { AppText, useAppTheme } from '@macrotracker/native-ui';
import type { WeekStart } from '@macrotracker/shared';
import { Pressable, StyleSheet, View } from 'react-native';
import { type CalendarMonth, weekdayHeaders } from '../calendar';

/** Up to half strength the day's number stays readable in the label color; only a full day needs white. */
const SHADE = [0, 0.15, 0.3, 0.5, 1];
/** A cell is a seventh of the screen: larger numbers wouldn't fit. */
export const MAX_TEXT_SCALE = 1.6;

/** The month's grid: a cell per day, shaded by its level; days with a workout can be tapped. */
export function MonthGrid({
  cal,
  weekStart,
  selected,
  onSelect,
}: {
  cal: CalendarMonth;
  weekStart: WeekStart;
  selected: string | null;
  onSelect: (date: string) => void;
}) {
  const { colors } = useAppTheme();
  return (
    <View>
      <View style={styles.week}>
        {weekdayHeaders(weekStart).map((d, i) => (
          <View key={i} style={styles.weekday}>
            <AppText variant="caption" color="secondaryLabel" maxFontSizeMultiplier={MAX_TEXT_SCALE}>
              {d}
            </AppText>
          </View>
        ))}
      </View>
      {cal.weeks.map((week) => (
        <View key={week[0]!.date} style={styles.week}>
          {week.map((c) => {
            const n = c.day?.workouts ?? 0;
            const label = `${c.date}: ${n === 0 ? 'no workout' : n === 1 ? '1 workout' : `${n} workouts`}`;
            return (
              <Pressable
                key={c.date}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected: c.date === selected, disabled: !c.inMonth }}
                disabled={!c.inMonth}
                onPress={() => onSelect(c.date)}
                style={styles.cell}
                testID={`day-${c.date}`}
              >
                {c.level > 0 ? (
                  <View
                    style={[
                      styles.dot,
                      { backgroundColor: colors.tintFill, opacity: c.inMonth ? SHADE[c.level] : 0.25 },
                    ]}
                  />
                ) : null}
                {c.date === selected ? (
                  <View style={[styles.dot, { borderWidth: 2, borderColor: colors.label }]} />
                ) : null}
                <AppText
                  variant="subheadline"
                  color={!c.inMonth ? 'tertiaryLabel' : c.level === 4 ? 'onTint' : 'label'}
                  maxFontSizeMultiplier={MAX_TEXT_SCALE}
                  style={[styles.dayNumber, { fontWeight: c.isToday ? '700' : '400' }]}
                >
                  {Number(c.date.slice(8))}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  week: { flexDirection: 'row' },
  cell: { flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  weekday: { flex: 1, alignItems: 'center', paddingVertical: 4 },
  dot: { position: 'absolute', top: 3, left: 3, right: 3, bottom: 3, borderRadius: 12 },
  dayNumber: { fontVariant: ['tabular-nums'] },
});
