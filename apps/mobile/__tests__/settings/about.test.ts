import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type EmbeddedConfig, appInfo, webUrl } from '../../src/settings/about';
import { LIBRARY_LICENSES } from '../../src/settings/licenses';

const root = join(__dirname, '../..');

describe('appInfo', () => {
  const config = {
    version: '0.3.0',
    ios: { buildNumber: '412' },
    android: { versionCode: 413 },
    extra: { commit: '96f85db1234abcd' },
  };

  it('reads the version, the platform’s build number and the short commit', () => {
    expect(appInfo(config, 'ios', false)).toEqual({
      version: '0.3.0',
      build: '412',
      commit: '96f85db',
      label: '0.3.0 (412)',
    });
    expect(appInfo(config, 'android', false).label).toBe('0.3.0 (413)');
  });

  it('build 1 is the unset default and isn’t shown; development builds say so', () => {
    const plain = { version: '0.1.0', android: { versionCode: 1 }, extra: { commit: null } };
    expect(appInfo(plain, 'android', false)).toEqual({
      version: '0.1.0',
      build: null,
      commit: null,
      label: '0.1.0',
    });
    expect(appInfo(config, 'android', true).label).toBe('0.3.0 (development)');
    expect(appInfo(null, 'ios', false).label).toBe('0.0.0');
  });

  it('ignores a commit that isn’t a string (an unset one can be embedded as {})', () => {
    const odd = {
      version: '0.1.0',
      ios: { buildNumber: '1' },
      extra: { commit: {} },
    } as unknown as EmbeddedConfig;
    expect(appInfo(odd, 'ios', false)).toEqual({
      version: '0.1.0',
      build: null,
      commit: null,
      label: '0.1.0',
    });
  });
});

describe('webUrl', () => {
  it('puts the web page on the signed-in server', () => {
    expect(webUrl('http://100.64.0.7:8080', '/fitness/import')).toBe('http://100.64.0.7:8080/fitness/import');
    expect(webUrl('https://mt.example.com/', '/fitness/import')).toBe(
      'https://mt.example.com/fitness/import',
    );
    expect(webUrl(null, '/fitness/import')).toBeNull();
  });
});

describe('licenses', () => {
  it('covers every dependency the app ships', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const patterns = LIBRARY_LICENSES.flatMap((e) => e.packages ?? []);
    const covered = (name: string) =>
      patterns.some((p) => (p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : p === name));
    const missing = Object.keys(pkg.dependencies).filter(
      (name) => !name.startsWith('@macrotracker/') && !covered(name),
    );
    expect(missing).toEqual([]);
    // Nor any the app no longer has.
    const names = LIBRARY_LICENSES.flatMap((e) => e.packages ?? []).filter((p) => !p.endsWith('*'));
    expect(names.filter((name) => !(name in pkg.dependencies))).toEqual([]);
  });
});
