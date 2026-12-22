import { describe, expect, it } from 'vitest';
import { apple, toCss } from '../src/index';

/** WCAG relative luminance contrast of two opaque hex colors. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
    const [r, g, bl] = [0, 2, 4].map((i) => {
      const v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('Apple tokens', () => {
  it.each(['light', 'dark'] as const)('blue text and fills reach 4.5:1 in %s', (s) => {
    const c = apple.colors[s];
    expect(contrast(c.tintText, c.groupedBackground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.tintText, c.secondaryGroupedBackground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.onTint, c.tintFill)).toBeGreaterThanOrEqual(4.5);
  });

  it('leaves the web tokens alone', () => expect(toCss()).not.toContain('0088ff'));
});
