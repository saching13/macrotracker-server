import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/* What `expo prebuild` would make of app.config.ts, without making it. */

it('asks iOS for no push: a free account can’t sign an app that does', () => {
  const root = join(__dirname, '..');
  const out = execFileSync(
    join(root, 'node_modules/.bin/expo'),
    ['config', '--type', 'introspect', '--json'],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'development', EXPO_NO_TELEMETRY: '1' },
    },
  );
  const { ios, android } = JSON.parse(out) as {
    ios: { entitlements: Record<string, unknown>; infoPlist: Record<string, unknown> };
    android: { blockedPermissions: string[] };
  };
  expect(ios.infoPlist.CFBundleDisplayName).toBe('MacroTracker'); // it did work the project out
  expect(ios.entitlements).not.toHaveProperty('aps-environment');
  expect(ios.infoPlist).not.toHaveProperty('UIBackgroundModes');
  expect(android.blockedPermissions).toContain('com.google.android.c2dm.permission.RECEIVE');
}, 60_000);
