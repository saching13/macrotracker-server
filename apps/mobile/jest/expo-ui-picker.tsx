import type { PickerItemProps, PickerProps } from '@expo/ui/community/picker';
import { Children, type ReactElement } from 'react';
import { Pressable, Text, View } from 'react-native';

type Item = ReactElement<PickerItemProps<string>>;

/** Stands in for the system wheel or drop-down: every item in view, each a `radio`. */
export function Picker({ selectedValue, onValueChange, children }: PickerProps<string>) {
  return (
    <View>
      {(Children.toArray(children) as Item[]).map(({ props: { value = '', label } }, i) => (
        <Pressable
          key={value}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === selectedValue }}
          onPress={() => onValueChange?.(value, i)}
        >
          <Text>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
Picker.Item = (_: PickerItemProps<string>) => null;
