import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SyncStatusInfo } from '@macrotracker/mobile-core';
import { offered, regionsText } from '../../src/settings/food-regions';
import { FOOD_LICENSES, LIBRARY_LICENSES } from '../../src/settings/licenses';
import { changes, connection, syncLine, syncedAgo, wouldLose } from '../../src/settings/words';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const state = (over: Partial<SyncStatusInfo>): SyncStatusInfo => ({
  phase: 'idle',
  lastSyncedAt: ago(2),
  pending: 0,
  rejected: 0,
  error: null,
  retryAt: null,
  available: true,
  dbError: null,
  syncNow: () => undefined,
  resetLocal: async () => undefined,
  ...over,
});

it('says how long ago', () => {
  expect([null, ago(0), ago(-3), ago(1), ago(59), ago(60), ago(150)].map((t) => syncedAgo(t, NOW))).toEqual([
    null,
    'just now',
    'just now', // the clock was set back
    '1 minute ago',
    '59 minutes ago',
    '1 hour ago',
    '2 hours ago',
  ]);
  expect(syncedAgo(ago(60 * 30), NOW)).toMatch(/Dec/);
});

it('says what waits, not only that something’s wrong', () => {
  expect(syncLine(state({}), NOW)).toBe('Synced 2 minutes ago');
  expect(syncLine(state({ lastSyncedAt: null }), NOW)).toBe('Not synced yet');
  expect(syncLine(state({ phase: 'offline', pending: 3 }), NOW)).toBe('Offline · 3 changes not synced');
  expect(syncLine(state({ pending: 1 }), NOW)).toBe('Waiting to sync · 1 change not synced');
  expect(syncLine(state({ phase: 'syncing', pending: 1 }), NOW)).toBe('Syncing…');
  expect(syncLine(state({ dbError: 'x' }), NOW)).toBe('Sync unavailable');
  expect(changes(1)).toBe('1 change');
});

it('Connected only after the server has answered', () => {
  expect(connection(state({}))).toBe('Connected');
  expect(connection(state({ lastSyncedAt: null }))).toBe('Not connected yet');
  expect(connection(state({ phase: 'offline' }))).toBe('No connection');
  expect(connection(state({ phase: 'blocked' }))).toBe('Sync paused');
});

it('names regions, and offers one that isn’t in the list', () => {
  expect(regionsText([])).toBe('Worldwide');
  expect(regionsText(['in', 'us'])).toBe('India, United States');
  expect(offered(['se', 'us'])[0]).toEqual({ code: 'se', name: 'SE' });
  expect(offered(['us']).filter((r) => r.code === 'us')).toHaveLength(1);
});

it('the licenses cover the food data and every dependency the app ships', () => {
  expect(FOOD_LICENSES.map((l) => l.title)).toEqual(['Open Food Facts', 'USDA FoodData Central']);
  const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  const shipped = Object.keys(pkg.dependencies).filter((n) => !n.startsWith('@macrotracker/'));
  const patterns = LIBRARY_LICENSES.flatMap((e) => e.packages ?? []);
  const covers = (p: string, name: string) =>
    p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : p === name;
  expect(shipped.filter((name) => !patterns.some((p) => covers(p, name)))).toEqual([]);
  // Nor any the app no longer has.
  expect(patterns.filter((p) => !shipped.some((name) => covers(p, name)))).toEqual([]);
});

it('says what another account would lose, photos by name', () => {
  expect([wouldLose(0, 0), wouldLose(1, 0), wouldLose(1, 1), wouldLose(3, 1), wouldLose(3, 2)]).toEqual([
    'Everything on this phone has synced.',
    '1 change on this phone hasn’t synced and will be lost.',
    '1 photo on this phone hasn’t synced and will be lost.',
    '3 changes on this phone, 1 of them a photo, haven’t synced and will be lost.',
    '3 changes on this phone, 2 of them photos, haven’t synced and will be lost.',
  ]);
});
