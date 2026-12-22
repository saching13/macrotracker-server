import { type AppleColors, type ColorScheme, apple } from '@macrotracker/design-tokens';
import { type ColorValue, Platform, PlatformColor, useColorScheme } from 'react-native';

export interface AppTheme {
  scheme: ColorScheme;
  /** For views and text: the system's own colors on iOS, which follow dark mode and Increase Contrast. */
  colors: Record<keyof AppleColors, ColorValue>;
  /** Plain hex or rgba values, for charts, SVG and native props that don't take system colors. */
  hex: AppleColors;
}

const ios = (hex: AppleColors): AppTheme['colors'] => ({
  label: PlatformColor('label'),
  secondaryLabel: PlatformColor('secondaryLabel'),
  tertiaryLabel: PlatformColor('tertiaryLabel'),
  separator: PlatformColor('separator'),
  groupedBackground: PlatformColor('systemGroupedBackground'),
  secondaryGroupedBackground: PlatformColor('secondarySystemGroupedBackground'),
  fill: PlatformColor('systemFill'),
  tint: PlatformColor('systemBlue'),
  green: PlatformColor('systemGreen'),
  red: PlatformColor('systemRed'),
  yellow: PlatformColor('systemYellow'),
  // System blue is too light for text on white, and for white text on it.
  tintText: hex.tintText,
  tintFill: hex.tintFill,
  onTint: hex.onTint,
});

const themeFor = (scheme: ColorScheme): AppTheme => {
  const hex = apple.colors[scheme];
  return { scheme, hex, colors: Platform.OS === 'ios' ? ios(hex) : hex };
};

const themes: Record<ColorScheme, AppTheme> = { light: themeFor('light'), dark: themeFor('dark') };

export function useAppTheme(): AppTheme {
  return themes[useColorScheme() === 'dark' ? 'dark' : 'light'];
}
