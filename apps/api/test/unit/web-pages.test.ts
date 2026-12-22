import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WEB_PAGES } from '../../src/routes/web.js';

/** The web app's routes, read from its router (apps/web/src/main.tsx). */
function webAppRoutes(): string[] {
  const src = readFileSync(new URL('../../../web/src/main.tsx', import.meta.url), 'utf8');
  const prefix: Record<string, string> = {
    root: '',
    macro: '/macro',
    fitness: '/fitness',
    history: '/fitness',
    library: '/fitness',
  };
  const found: string[] = [];
  for (const m of src.matchAll(/getParentRoute: \(\) => (\w+),\s*path: '([^']*)'/g)) {
    const base = prefix[m[1]!];
    if (base === undefined) throw new Error(`unknown parent route ${m[1]}`);
    const path = `${base}${m[2] === '/' && base ? '' : m[2]}`.replace(/\$(\w+)/g, ':$1');
    found.push(path);
  }
  return found;
}

describe('web pages', () => {
  it('serves every route the web app has, so deep links and reloads work', () => {
    const routes = webAppRoutes();
    expect(routes.length).toBeGreaterThan(10);
    expect(routes.filter((r) => !WEB_PAGES.includes(r))).toEqual([]);
  });

  it('still serves the addresses from before nutrition moved to /macro', () => {
    for (const old of ['/', '/diary', '/recipes', '/weight', '/settings']) expect(WEB_PAGES).toContain(old);
    for (const now of ['/macro', '/macro/diary', '/macro/recipes', '/macro/weight', '/macro/settings']) {
      expect(WEB_PAGES).toContain(now);
    }
  });
});
