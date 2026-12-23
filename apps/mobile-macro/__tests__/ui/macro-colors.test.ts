import { apple } from '@macrotracker/design-tokens';
import { macroColors } from '../../src/ui/macro-colors';

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.length === 4 ? hex[(i + 1) / 2]!.repeat(2) : hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

describe.each(['light', 'dark'] as const)('%s', (scheme) => {
  const { label, secondaryGroupedBackground, groupedBackground } = apple.colors[scheme];
  it.each(['protein', 'carbs', 'fat', 'calories'] as const)('%s can be read', (macro) => {
    const { tint, text } = macroColors[scheme][macro];
    for (const background of [tint, secondaryGroupedBackground, groupedBackground]) {
      expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(label, tint)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(['protein', 'carbs', 'fat', 'calories'] as const)('text on full %s can be read', (macro) => {
    const { fill, onFill } = macroColors[scheme][macro];
    expect(contrast(onFill, fill)).toBeGreaterThanOrEqual(4.5);
  });
});
