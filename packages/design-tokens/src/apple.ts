/**
 * Apple's values (Human Interface Guidelines) for the mobile apps' native
 * design: system color fallbacks, blue shades with enough contrast for text
 * and buttons, the iOS text styles and list metrics. On iOS the apps use the
 * system's own colors where they can (packages/native-ui); these hex values
 * are for Android, charts and SVG. The web app gets
 * them as CSS variables (css.ts).
 */
import { type ColorScheme, type Colors, type Weight, colors } from './tokens.ts';

export interface AppleColors {
  label: string;
  secondaryLabel: string;
  tertiaryLabel: string;
  separator: string;
  groupedBackground: string;
  secondaryGroupedBackground: string;
  fill: string;
  /** Icons, selection and charts. Too light for text on white. */
  tint: string;
  /** Blue text: at least 4.5:1 on both backgrounds. */
  tintText: string;
  /** Filled buttons, with `onTint` on top. */
  tintFill: string;
  onTint: string;
  green: string;
  red: string;
  yellow: string;
}

export type TextStyleName =
  'largeTitle' | 'title2' | 'headline' | 'body' | 'subheadline' | 'footnote' | 'caption';

export interface AppleTextStyle {
  fontSize: number;
  lineHeight: number;
  fontWeight: Weight;
}

/** The surfaces and labels both designs share. */
const shared = (c: Colors) => ({
  label: c.label,
  secondaryLabel: c.secondaryLabel,
  tertiaryLabel: c.tertiaryLabel,
  separator: c.separator,
  groupedBackground: c.groupedBackground,
  secondaryGroupedBackground: c.secondaryGroupedBackground,
  fill: c.fill,
});

const appleColors: Record<ColorScheme, AppleColors> = {
  light: {
    ...shared(colors.light),
    tint: '#0088ff',
    tintText: '#0064c8',
    tintFill: '#0071e3',
    onTint: '#ffffff',
    green: '#34c759',
    red: colors.light.danger,
    yellow: '#ffcc00',
  },
  dark: {
    ...shared(colors.dark),
    tint: '#0091ff',
    tintText: '#0091ff',
    tintFill: '#0071e3',
    onTint: '#ffffff',
    green: '#30d158',
    red: colors.dark.danger,
    yellow: '#ffd60a',
  },
};

const text: Record<TextStyleName, AppleTextStyle> = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700' },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 22, fontWeight: '400' },
  subheadline: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
};

export const apple = {
  colors: appleColors,
  text,
  metrics: {
    /** Inset grouped lists. */
    listRadius: 26,
    margin: 16,
    rowHeight: 52,
    /** The smallest tap area. */
    minTouch: 44,
  },
} as const;
