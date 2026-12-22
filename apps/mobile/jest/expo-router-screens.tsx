import type { ReactNode } from 'react';
import { Pressable, Text } from 'react-native';

/** For a screen tested without a navigator: its header buttons, rendered in place. */
export const Stack = {
  Screen: () => null,
  Toolbar: Object.assign(({ children }: { children?: ReactNode }) => <>{children}</>, {
    Button: (p: {
      children?: ReactNode;
      accessibilityLabel?: string;
      disabled?: boolean;
      onPress?: () => void;
    }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={p.accessibilityLabel}
        disabled={p.disabled}
        onPress={p.onPress}
      >
        <Text>{p.children}</Text>
      </Pressable>
    ),
  }),
};
