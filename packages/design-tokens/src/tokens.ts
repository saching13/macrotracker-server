/**
 * The app's design system tokens (MacroTracker docs/design/DESIGN.md), for the
 * web app (generated into apps/web/src/tokens.css, see `toCss`) and the
 * mobile app (React Native style values). One source, two platforms.
 *
 * - iOS semantic colors for light and dark.
 * - Solid grouped surfaces for content.
 * - Glass only on the navigation bar, the tab bar and sheets; opaque surfaces
 *   when the reader asks for less transparency or more contrast.
 *
 * Colors are hex or comma `rgba()` strings, which both CSS and React Native
 * parse. Lengths are unitless numbers: points in React Native, `px` in CSS.
 */

export type ColorScheme = 'light' | 'dark';

export interface Colors {
  label: string;
  secondaryLabel: string;
  tertiaryLabel: string;
  fill: string;
  secondaryFill: string;
  tertiaryFill: string;
  separator: string;
  groupedBackground: string;
  secondaryGroupedBackground: string;
  /** The glass bars' tint over the blur. */
  glassTint: string;
  glassShadow: string;
  /** Sheets are thicker than the bars: text-heavy, and what's under shouldn't show through. */
  sheetTint: string;
  danger: string;
  kcal: string;
  protein: string;
  carb: string;
  fat: string;
  weight: string;
}

export const colors: Record<ColorScheme, Colors> = {
  light: {
    label: '#000',
    secondaryLabel: 'rgba(60, 60, 67, 0.75)',
    tertiaryLabel: 'rgba(60, 60, 67, 0.3)',
    fill: 'rgba(120, 120, 128, 0.2)',
    secondaryFill: 'rgba(120, 120, 128, 0.16)',
    tertiaryFill: 'rgba(118, 118, 128, 0.12)',
    separator: 'rgba(60, 60, 67, 0.29)',
    groupedBackground: '#f2f2f7',
    secondaryGroupedBackground: '#fff',
    glassTint: 'rgba(255, 255, 255, 0.72)',
    glassShadow: 'rgba(0, 0, 0, 0.12)',
    sheetTint: 'rgba(247, 247, 250, 0.94)',
    danger: '#d70015',
    kcal: '#3f82f0',
    protein: '#f4703f',
    carb: '#3fa56e',
    fat: '#e8ae2c',
    weight: '#8e5cf0',
  },
  dark: {
    label: '#fff',
    secondaryLabel: 'rgba(235, 235, 245, 0.6)',
    tertiaryLabel: 'rgba(235, 235, 245, 0.3)',
    fill: 'rgba(120, 120, 128, 0.36)',
    secondaryFill: 'rgba(120, 120, 128, 0.32)',
    tertiaryFill: 'rgba(118, 118, 128, 0.24)',
    separator: 'rgba(84, 84, 88, 0.65)',
    groupedBackground: '#000',
    secondaryGroupedBackground: '#1c1c1e',
    glassTint: 'rgba(44, 44, 46, 0.72)',
    glassShadow: 'rgba(0, 0, 0, 0.4)',
    sheetTint: 'rgba(28, 28, 30, 0.94)',
    danger: '#ff6961',
    kcal: '#689ffa',
    protein: '#ff8660',
    carb: '#5dba87',
    fat: '#ffd15e',
    weight: '#b18cff',
  },
};

export const radius = {
  card: 16,
  control: 12,
  sheet: 28,
  /** Fully rounded: buttons, the floating tab bar and its items. */
  pill: 999,
} as const;

export const space = {
  xs: 4,
  s: 8,
  m: 12,
  l: 16,
  xl: 24,
} as const;

export const layout = {
  barHeight: 56,
  tabHeight: 64,
  /** The smallest touch target. */
  minTouch: 48,
  /** The widest a content column gets on large screens. */
  contentMaxWidth: 720,
} as const;

/** Figtree, with the platform font as the fallback (DESIGN.md). */
export const fontFamily = {
  name: 'Figtree',
  css: "Figtree, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
} as const;

export type Weight = '400' | '500' | '600' | '700';
export interface TextStyle {
  /**
   * The family's name. React Native picks the face by `fontWeight`; the app
   * bundles one static face per weight (apps/mobile/assets/fonts).
   */
  fontFamily: typeof fontFamily.name;
  fontSize: number;
  fontWeight: Weight;
  lineHeight?: number;
}

const f = fontFamily.name;
export const typography = {
  /** The large page title. */
  largeTitle: { fontFamily: f, fontSize: 32, fontWeight: '700' },
  /** Section and sheet titles, and headline numbers. */
  title: { fontFamily: f, fontSize: 20, fontWeight: '700' },
  /** The navigation bar's small title. */
  headline: { fontFamily: f, fontSize: 17, fontWeight: '600' },
  body: { fontFamily: f, fontSize: 16, fontWeight: '400', lineHeight: 22 },
  /** Footnotes, section headers and secondary details. */
  footnote: { fontFamily: f, fontSize: 13, fontWeight: '400' },
  /** Tab bar labels. */
  caption: { fontFamily: f, fontSize: 12, fontWeight: '400' },
} as const satisfies Record<string, TextStyle>;

/** Section headers: uppercase, tracked out, secondary label color. */
export const sectionHeaderLetterSpacing = 0.4;

/**
 * Glass (the functional layer). CSS uses `backdrop-filter: blur(24px)
 * saturate(180%)`; on iOS and Android, expo-blur's `intensity` approximates
 * the radius. Under reduced transparency or more contrast, glass becomes the
 * opaque `secondaryGroupedBackground`.
 */
export const glass = {
  blurRadius: 24,
  saturate: 1.8,
  /** expo-blur `intensity` (0–100) that looks closest to the web's blur. */
  nativeIntensity: 60,
  /** Dims what's behind a sheet. */
  backdrop: 'rgba(0, 0, 0, 0.35)',
} as const;

/** The loading orb's gradient stops, in order (it spins; still under reduced motion). */
export function orbStops(scheme: ColorScheme): string[] {
  const c = colors[scheme];
  return [c.kcal, c.protein, c.carb, c.fat, c.kcal];
}

const cssNames: Record<keyof Colors, string> = {
  label: 'label',
  secondaryLabel: 'secondary-label',
  tertiaryLabel: 'tertiary-label',
  fill: 'fill',
  secondaryFill: 'secondary-fill',
  tertiaryFill: 'tertiary-fill',
  separator: 'separator',
  groupedBackground: 'grouped-background',
  secondaryGroupedBackground: 'secondary-grouped-background',
  glassTint: 'glass-tint',
  glassShadow: 'glass-shadow',
  sheetTint: 'sheet-tint',
  danger: 'danger',
  kcal: 'kcal',
  protein: 'protein',
  carb: 'carb',
  fat: 'fat',
  weight: 'weight',
};

function colorVars(scheme: ColorScheme, indent: string): string[] {
  return (Object.keys(cssNames) as (keyof Colors)[]).map(
    (k) => `${indent}--${cssNames[k]}: ${colors[scheme][k]};`,
  );
}

/**
 * The CSS custom properties the web app's styles.css uses, light by default
 * and dark under `prefers-color-scheme: dark`. Written to
 * apps/web/src/tokens.css by `pnpm --filter @macrotracker/design-tokens gen:css`.
 */
export function toCss(): string {
  return [
    '/* Generated from packages/design-tokens (pnpm --filter @macrotracker/design-tokens gen:css). Do not edit. */',
    '',
    ':root {',
    '  color-scheme: light dark;',
    ...colorVars('light', '  '),
    '',
    `  --radius-card: ${radius.card}px;`,
    `  --radius-control: ${radius.control}px;`,
    `  --radius-sheet: ${radius.sheet}px;`,
    ...Object.entries(space).map(([k, v]) => `  --space-${k}: ${v}px;`),
    `  --bar-height: ${layout.barHeight}px;`,
    `  --tab-height: ${layout.tabHeight}px;`,
    '}',
    '',
    '@media (prefers-color-scheme: dark) {',
    '  :root {',
    ...colorVars('dark', '    '),
    '  }',
    '}',
    '',
  ].join('\n');
}
