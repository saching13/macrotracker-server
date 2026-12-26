import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/* What `expo prebuild` would make of app.config.ts, without making it. */

interface Config {
  ios: { entitlements: Record<string, unknown>; infoPlist: Record<string, unknown> };
  android: { blockedPermissions: string[] };
  extra: Record<string, unknown>;
}

function introspect(env: Record<string, string> = {}): Config {
  const root = join(__dirname, '..');
  const { MT_HEALTH: _, ...rest } = process.env;
  const out = execFileSync(
    join(root, 'node_modules/.bin/expo'),
    ['config', '--type', 'introspect', '--json'],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...rest, NODE_ENV: 'development', EXPO_NO_TELEMETRY: '1', ...env },
    },
  );
  const config = JSON.parse(out) as Config;
  expect(config.ios.infoPlist.CFBundleDisplayName).toBe('MacroTracker'); // it did work the project out
  return config;
}

it('asks iOS for no push: a free account can’t sign an app that does. Nor for Health, which SideStore can’t', () => {
  const { ios, android, extra } = introspect();
  expect(ios.entitlements).not.toHaveProperty('aps-environment');
  expect(ios.infoPlist).not.toHaveProperty('UIBackgroundModes');
  expect(android.blockedPermissions).toContain('com.google.android.c2dm.permission.RECEIVE');
  expect(JSON.stringify([ios, extra])).not.toMatch(/health/i);
}, 60_000);

it('MT_HEALTH=1 adds Apple Health, and nothing else a free account can’t sign', () => {
  const { ios, extra } = introspect({ MT_HEALTH: '1' });
  expect(extra.health).toBe(true);
  expect(ios.entitlements['com.apple.developer.healthkit']).toBe(true);
  expect(Object.keys(ios.entitlements).filter((k) => k.includes('healthkit.'))).toEqual([]);
  expect(ios.infoPlist.NSHealthShareUsageDescription).toBeTruthy();
  expect(ios.infoPlist.NSHealthUpdateUsageDescription).toBeTruthy();
  expect(ios.entitlements).not.toHaveProperty('aps-environment');
  expect(ios.infoPlist).not.toHaveProperty('UIBackgroundModes');
}, 60_000);
