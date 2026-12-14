import { radius, typography } from '@macrotracker/design-tokens';
import type { WeekStart } from '@macrotracker/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { type CalendarMonth, weekdayHeaders } from '../calendar';

const SHADE = [0, 0.3, 0.55, 0.8, 1];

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
  const { colors } = useTheme();
  return (
    <View>
      <View style={styles.week}>
        {weekdayHeaders(weekStart).map((d, i) => (
          <Text
            key={i}
            style={[typography.caption, styles.cell, { color: colors.secondaryLabel, textAlign: 'center' }]}
          >
            {d}
          </Text>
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
                      { backgroundColor: colors.carb, opacity: c.inMonth ? SHADE[c.level] : 0.25 },
                    ]}
                  />
                ) : null}
                {c.date === selected ? (
                  <View style={[styles.dot, { borderWidth: 2, borderColor: colors.label }]} />
                ) : null}
                <Text
                  style={[
                    typography.footnote,
                    styles.dayNumber,
                    {
                      color: !c.inMonth ? colors.tertiaryLabel : c.level >= 3 ? '#fff' : colors.label,
                      fontWeight: c.isToday ? '700' : '400',
                    },
                  ]}
                >
                  {Number(c.date.slice(8))}
                </Text>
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
  dot: { position: 'absolute', top: 3, left: 3, right: 3, bottom: 3, borderRadius: radius.control },
  dayNumber: { fontVariant: ['tabular-nums'] },
});
