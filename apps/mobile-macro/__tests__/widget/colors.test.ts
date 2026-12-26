import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { colors } from '@macrotracker/design-tokens';

/* The widget is drawn by the Home Screen, which reads its colors from Android's own files. */

const res = join(__dirname, '../../modules/widget/android/src/main/res');
const inFile = (folder: string) =>
  Object.fromEntries(
    [
      ...readFileSync(join(res, folder, 'colors.xml'), 'utf8').matchAll(
        /<color name="widget_(\w+)">(#\w+)</g,
      ),
    ].map((m) => [m[1], m[2]!.toLowerCase()]),
  );

/** `#rgb`, `#rrggbb` or `rgba(…)`, as Android's `#aarrggbb`. */
function android(color: string): string {
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, '0');
  const rgba = /rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/.exec(color);
  if (rgba)
    return `#${hex(Number(rgba[4]) * 255)}${rgba
      .slice(1, 4)
      .map((v) => hex(Number(v)))
      .join('')}`;
  const digits = color.slice(1);
  return `#ff${digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits}`;
}

it.each([
  ['values', 'light'],
  ['values-night', 'dark'],
] as const)('%s has the app’s %s colors', (folder, scheme) => {
  const c = colors[scheme];
  expect(inFile(folder)).toEqual({
    surface: android(c.secondaryGroupedBackground),
    label: android(c.label),
    secondary: android(c.secondaryLabel),
    track: android(c.fill),
    bar: android(c.kcal),
  });
});
