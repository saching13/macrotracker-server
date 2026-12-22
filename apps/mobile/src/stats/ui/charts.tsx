import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { enumLabel } from '../view';

// Until every screen imports them from the kit.
export { BarChart, HBar, LineChart } from '@macrotracker/native-ui';

/** A segmented control (Duration / Volume / Reps). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  name,
  labels,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  name: string;
  labels?: Partial<Record<T, string>>;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.segmented, { backgroundColor: colors.tertiaryFill }]} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o === value;
        const text = labels?.[o] ?? enumLabel(o);
        return (
          <Pressable
            key={o}
            accessibilityRole="radio"
            accessibilityLabel={`${name}: ${text}`}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o)}
            style={[styles.segment, on && { backgroundColor: colors.secondaryGroupedBackground }]}
          >
            <Text style={[typography.footnote, { color: colors.label, fontWeight: on ? '600' : '400' }]}>
              {text}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A row of chips to filter by (with "All"). */
export function FilterChips<T extends string>({
  values,
  value,
  onChange,
  name,
}: {
  values: readonly T[];
  value: T | null;
  onChange: (v: T | null) => void;
  name: string;
}) {
  const { colors } = useTheme();
  const chip = (v: T | null) => {
    const on = v === value;
    const text = v === null ? `All ${name.toLowerCase()}` : enumLabel(v);
    return (
      <Pressable
        key={v ?? '_all'}
        accessibilityRole="radio"
        accessibilityLabel={`${name}: ${text}`}
        accessibilityState={{ selected: on }}
        onPress={() => onChange(v)}
        style={[styles.chip, { backgroundColor: on ? colors.label : colors.fill }]}
      >
        <Text style={[typography.footnote, { color: on ? colors.secondaryGroupedBackground : colors.label }]}>
          {text}
        </Text>
      </Pressable>
    );
  };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {chip(null)}
      {values.map(chip)}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  segmented: { flexDirection: 'row', borderRadius: radius.control, padding: 2 },
  segment: {
    flex: 1,
    minHeight: layout.minTouch - 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.control - 2,
  },
  chips: { gap: space.s, paddingVertical: space.xs },
  chip: {
    minHeight: layout.minTouch - 12,
    paddingHorizontal: space.m,
    borderRadius: radius.pill,
    justifyContent: 'center',
  },
});
