import { Picker } from '@expo/ui/community/picker';
import { apple } from '@macrotracker/design-tokens';
import { Platform, StyleSheet, View } from 'react-native';
import { AppText } from './text.tsx';

export interface WheelColumn {
  key: string;
  label: string;
  /** The system matches items by string, so values are strings even for numbers. */
  items: readonly { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}

/** One column: its label over the system's wheel. The wheel has no name of its own for screen readers. */
function Wheel({ column: { label, items, value, onChange } }: { column: WheelColumn }) {
  const at = items.findIndex((i) => i.value === value);
  const pick = (v: string | undefined) => {
    if (v !== undefined && v !== value) onChange(v);
  };
  const content = (
    <>
      <AppText variant="footnote" color="secondaryLabel" style={styles.label}>
        {label}
      </AppText>
      <Picker<string> selectedValue={value} onValueChange={pick} style={styles.wheel}>
        {items.map((i) => (
          <Picker.Item key={i.value} value={i.value} label={i.label} />
        ))}
      </Picker>
    </>
  );
  // A drop-down's list has to be reachable, so there the system's own parts are read.
  if (Platform.OS === 'android') return <View style={styles.column}>{content}</View>;
  return (
    <View
      style={styles.column}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: items[at]?.label ?? '' }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) =>
        pick(items[at + (e.nativeEvent.actionName === 'increment' ? 1 : -1)]?.value)
      }
    >
      {content}
    </View>
  );
}

/** Wheels side by side, for a value in parts (feet and inches): the system's on iOS, its drop-down on Android. */
export function Wheels({ columns }: { columns: readonly WheelColumn[] }) {
  return (
    <View style={styles.wheels}>
      {columns.map((c) => (
        <Wheel key={c.key} column={c} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wheels: { flexDirection: 'row', gap: 8, paddingHorizontal: apple.metrics.margin, paddingVertical: 10 },
  // A wheel wider than its column would take the touches meant for the next one.
  column: { flex: 1, overflow: 'hidden' },
  label: { textAlign: 'center', paddingBottom: 4 },
  // The system's wheel is 320 points wide whatever its room, and starts at the left: centered, a
  // narrower column cuts both sides alike and its numbers stay in the middle.
  wheel: Platform.OS === 'ios' ? { width: 320, alignSelf: 'center' } : {},
});
