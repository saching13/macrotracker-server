import type { SegmentedControlProps } from '@expo/ui/community/segmented-control';
import { Pressable, Text, View } from 'react-native';

/** Stands in for the system segmented control: each segment a `tab`. */
export function SegmentedControl({ values = [], selectedIndex, onChange }: SegmentedControlProps) {
  return (
    <View>
      {values.map((value, i) => (
        <Pressable
          key={value}
          accessibilityRole="tab"
          accessibilityState={{ selected: i === selectedIndex }}
          onPress={() => onChange?.({ nativeEvent: { selectedSegmentIndex: i, value } })}
        >
          <Text>{value}</Text>
        </Pressable>
      ))}
    </View>
  );
}
