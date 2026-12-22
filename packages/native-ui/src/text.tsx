import { type AppleColors, type TextStyleName, apple } from '@macrotracker/design-tokens';
import type { ReactNode } from 'react';
import { Text, type TextProps } from 'react-native';
import { useAppTheme } from './theme.tsx';

/** Text in the system font and an iOS text style; it scales with Dynamic Type. */
export function AppText({
  variant = 'body',
  color = 'label',
  style,
  children,
  ...rest
}: { variant?: TextStyleName; color?: keyof AppleColors; children: ReactNode } & TextProps) {
  const { colors } = useAppTheme();
  return (
    <Text {...rest} style={[apple.text[variant], { color: colors[color] }, style]}>
      {children}
    </Text>
  );
}
