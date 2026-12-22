import { apple, type AppleColors } from './apple.ts';
import { type ColorScheme, type Colors, colors, layout, radius, space } from './tokens.ts';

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

const appleNames = {
  tint: 'tint',
  tintText: 'tint-text',
  tintFill: 'tint-fill',
  onTint: 'on-tint',
  green: 'green',
  red: 'red',
  yellow: 'yellow',
} as const satisfies Partial<Record<keyof AppleColors, string>>;

/** What only the web draws itself: the sidebar, a segmented control's
 * chosen part, a switch dark enough for its white knob, and
 * blue and red text that reads on the gray fill (buttons, the current place). */
const webOnly: Record<ColorScheme, Record<string, string>> = {
  light: {
    'segment-on': '#ffffff',
    sidebar: '#ececf0',
    'switch-on': '#248a3d',
    'tint-on-fill': '#0058b0',
    'red-on-fill': '#b30012',
  },
  dark: {
    'segment-on': '#636366',
    sidebar: '#161618',
    'switch-on': '#248a3d',
    'tint-on-fill': '#5cb8ff',
    'red-on-fill': '#ff9b95',
  },
};

function colorVars(scheme: ColorScheme, indent: string): string[] {
  return [
    ...(Object.keys(cssNames) as (keyof Colors)[]).map(
      (k) => `${indent}--${cssNames[k]}: ${colors[scheme][k]};`,
    ),
    ...(Object.keys(appleNames) as (keyof typeof appleNames)[]).map(
      (k) => `${indent}--${appleNames[k]}: ${apple.colors[scheme][k]};`,
    ),
    ...Object.entries(webOnly[scheme]).map(([k, v]) => `${indent}--${k}: ${v};`),
  ];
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
