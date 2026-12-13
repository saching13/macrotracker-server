import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Colors, colors, toCss } from '../src/index';

describe('design tokens', () => {
  it('apps/web/src/tokens.css is up to date (run make gen-tokens)', () => {
    const css = readFileSync(new URL('../../../apps/web/src/tokens.css', import.meta.url), 'utf8');
    expect(css).toBe(toCss());
  });

  it('light and dark define the same colors, in a form React Native parses', () => {
    expect(Object.keys(colors.dark).sort()).toEqual(Object.keys(colors.light).sort());
    const parseable = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0|1|0?\.\d+)\))$/;
    for (const scheme of [colors.light, colors.dark]) {
      for (const k of Object.keys(scheme) as (keyof Colors)[]) expect(scheme[k]).toMatch(parseable);
    }
  });
});
