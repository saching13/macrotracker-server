import { describe, expect, it } from 'vitest';
import { apple, type ColorScheme, toCss } from '../src/index';

type Rgba = [number, number, number, number];

function parse(c: string): Rgba {
  if (c.startsWith('#')) {
    const h = c.length === 4 ? [...c.slice(1)].map((x) => x + x).join('') : c.slice(1);
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1) as Rgba;
  }
  return c.match(/[\d.]+/g)!.map(Number) as Rgba;
}

/** A see-through color laid over an opaque one. */
function over(fg: string, bg: string): string {
  const [f, b] = [parse(fg), parse(bg)];
  const mix = [0, 1, 2].map((i) => Math.round(f[i]! * f[3] + b[i]! * (1 - f[3])));
  return `rgba(${mix.join(', ')}, 1)`;
}

/** WCAG contrast of `fg` (which may be see-through) on an opaque `bg`. */
function contrast(fg: string, bg: string): number {
  const b = parse(bg);
  const f = parse(fg);
  const mixed = [0, 1, 2].map((i) => f[i]! * f[3] + b[i]! * (1 - f[3]));
  const lum = (c: number[]) => {
    const [r, g, bl] = c.slice(0, 3).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(mixed), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The variables of one scheme, as the browser would resolve them. */
function vars(scheme: ColorScheme): Record<string, string> {
  const [light, dark] = toCss().split('@media (prefers-color-scheme: dark)') as [string, string];
  const read = (css: string) =>
    Object.fromEntries([...css.matchAll(/--([\w-]+): ([^;]+);/g)].map((m) => [m[1]!, m[2]!]));
  return scheme === 'light' ? read(light) : { ...read(light), ...read(dark) };
}

describe('the web app’s colors', () => {
  it.each(['light', 'dark'] as const)('are the phone’s (%s)', (scheme) => {
    const v = vars(scheme);
    const c = apple.colors[scheme];
    expect(v).toMatchObject({
      tint: c.tint,
      'tint-text': c.tintText,
      'tint-fill': c.tintFill,
      'on-tint': c.onTint,
      green: c.green,
      red: c.red,
      yellow: c.yellow,
    });
  });

  it.each(['light', 'dark'] as const)('have enough contrast for text (%s)', (scheme) => {
    const v = vars(scheme);
    for (const bg of ['grouped-background', 'secondary-grouped-background', 'sidebar']) {
      for (const fg of ['label', 'secondary-label', 'tint-text', 'red']) {
        expect(contrast(v[fg]!, v[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // Blue and red on the gray fill, which itself lies on a card, the page or the sidebar.
    for (const bg of ['grouped-background', 'secondary-grouped-background', 'sidebar']) {
      for (const fg of ['tint-on-fill', 'red-on-fill']) {
        expect(contrast(v[fg]!, over(v.fill!, v[bg]!)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(v['on-tint']!, v['tint-fill']!)).toBeGreaterThanOrEqual(4.5);
    // The switch: its white knob against the track.
    expect(contrast('#ffffff', v['switch-on']!)).toBeGreaterThanOrEqual(3);
  });
});
