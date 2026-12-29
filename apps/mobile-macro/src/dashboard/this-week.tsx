import { AppText, BarChart, Icon, Menu, Section, useAppTheme, useLargeText } from '@macrotracker/native-ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { DiaryWeekDay } from '../data/types';
import { useEnergy } from '../ui/energy';
import { MACROS } from '../ui/format';
import { useMacroColors } from '../ui/macro-colors';
import { weekBars } from './week';

const CHOICES = [{ key: 'kcal', title: 'Calories', color: 'calories' }, ...MACROS] as const;

/** Monday to Sunday, each day against its target, with a menu for what's shown. */
export function ThisWeek({ week, today }: { week: readonly DiaryWeekDay[]; today: string }) {
  const { colors } = useAppTheme();
  const stacked = useLargeText();
  const macro = useMacroColors();
  const energy = useEnergy();
  const [show, setShow] = useState<(typeof CHOICES)[number]>(CHOICES[0]);
  return (
    <View style={styles.section}>
      <View testID="this-week-header" style={[styles.header, stacked ? styles.stacked : null]}>
        <AppText
          variant="headline"
          color="secondaryLabel"
          accessibilityRole="header"
          // As wide as there's room for: at its own width, Android can wrap the last word out of sight.
          style={stacked ? null : styles.title}
        >
          This Week
        </AppText>
        <Menu
          accessibilityLabel={`Show: ${show.title}`}
          items={CHOICES.map((c) => ({
            key: c.key,
            title: c.title,
            checked: c.key === show.key,
            onPress: () => setShow(c),
          }))}
        >
          <View style={styles.menu}>
            <AppText color="tintText">{show.title}</AppText>
            <Icon name="choose" size={14} color={colors.tintText} />
          </View>
        </Menu>
      </View>
      <Section>
        <View testID="dashboard-chart" style={styles.chart}>
          <BarChart
            label={show.title}
            bars={weekBars(week, show.key, energy)}
            initialKey={today}
            color={macro[show.color].fill}
          />
        </View>
      </Section>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { flex: 1 },
  // The menu is a full tap area high; the title stays as far from the cards as the other sections'.
  section: { marginTop: -11 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: -4,
  },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', marginTop: 11, marginBottom: 0 },
  menu: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chart: { padding: 16 },
});
