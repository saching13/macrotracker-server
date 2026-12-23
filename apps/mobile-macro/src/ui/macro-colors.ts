import { type ColorScheme, colors } from '@macrotracker/design-tokens';
import { useAppTheme } from '@macrotracker/native-ui';

/*
 * The macros' colors, the same on every screen and in the web app. Color is
 * never the only signal: put the name or the number beside it.
 */

export interface MacroColor {
  /** Bars and rings. Too light for text. */
  fill: string;
  /** A soft background; the label color and `text` are readable on it. */
  tint: string;
  /** Text: at least 4.5:1 on `tint`, on cards and on the page. */
  text: string;
}

export type MacroColors = Record<'protein' | 'carbs' | 'fat' | 'calories', MacroColor>;

const light = colors.light;
const dark = colors.dark;

export const macroColors: Record<ColorScheme, MacroColors> = {
  light: {
    protein: { fill: light.protein, tint: '#fcdccf', text: '#a83810' },
    carbs: { fill: light.carb, tint: '#d0e9db', text: '#1f7044' },
    fat: { fill: light.fat, tint: '#f9e7bf', text: '#7d5600' },
    calories: { fill: light.kcal, tint: '#d9ebff', text: '#0064c8' },
  },
  dark: {
    protein: { fill: dark.protein, tint: '#4a2a1f', text: dark.protein },
    carbs: { fill: dark.carb, tint: '#1f3d2d', text: dark.carb },
    fat: { fill: dark.fat, tint: '#45391b', text: dark.fat },
    calories: { fill: dark.kcal, tint: '#1f3252', text: dark.kcal },
  },
};

export const useMacroColors = (): MacroColors => macroColors[useAppTheme().scheme];
