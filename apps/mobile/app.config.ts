import type { ConfigContext, ExpoConfig } from 'expo/config';
import { type ConfigPlugin, withAndroidManifest } from 'expo/config-plugins';

/*
 * The source of truth for the native projects: `expo prebuild` generates
 * android/ and ios/ from this file (they are not committed).
 *
 * Plain HTTP must keep working: a self-hosted server on a tailnet or LAN
 * often has no TLS (Tailscale's WireGuard already encrypts the hop).
 *
 * - iOS App Transport Security blocks plain HTTP by default.
 *   `NSAllowsLocalNetworking` allows local names (`.local`, unqualified hosts)
 *   and IP addresses, which covers a tailnet `100.x` address. Hostnames need an
 *   `NSExceptionDomains` entry: MagicDNS names (`*.ts.net`) are allowed by
 *   default; add your own with `MT_HTTP_HOSTS=nas.example.lan,other.host`
 *   (comma-separated, subdomains included) when running prebuild.
 * - Android blocks cleartext in release builds. The server URL is typed in at
 *   sign-in, so it can't be scoped to known hosts (network security configs
 *   match domains, not address ranges): `usesCleartextTraffic` allows it.
 */
const httpHosts = ['ts.net', ...(process.env.MT_HTTP_HOSTS ?? '').split(',')]
  .map((h) => h.trim())
  .filter(Boolean);

/*
 * Release numbering. `version` is the user-facing version (bump it for a
 * release). The build number (Android `versionCode`, iOS `buildNumber`) must
 * only go up between installs of the same app: `make mobile-apk` and
 * `make mobile-ios` pass the commit count of HEAD as `MT_BUILD_NUMBER`, and
 * the short commit as `MT_GIT_COMMIT` (shown under Settings › About). Builds
 * that don't (Metro, `expo export`) are build 1.
 */
const VERSION = '0.1.0';
const buildNumber = /^[1-9]\d{0,8}$/.test(process.env.MT_BUILD_NUMBER ?? '')
  ? Number(process.env.MT_BUILD_NUMBER)
  : 1;
const commit = /^[0-9a-f]{7,40}$/.test(process.env.MT_GIT_COMMIT ?? '') ? process.env.MT_GIT_COMMIT! : null;

const withCleartextTraffic: ConfigPlugin = (config) =>
  withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application?.[0];
    if (app) app.$['android:usesCleartextTraffic'] = 'true';
    return c;
  });

export default ({ config }: ConfigContext): ExpoConfig =>
  withCleartextTraffic({
    ...config,
    name: 'MacroTracker Fitness',
    slug: 'macrotracker-fitness',
    scheme: 'mtfitness',
    version: VERSION,
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    // Original placeholder art (scripts/gen-icons.py). No splash image (no
    // expo-splash-screen): a plain launch screen (Android 12+ shows the icon),
    // then the app's own loading orb.
    icon: './assets/icon.png',
    extra: { commit },
    ios: {
      buildNumber: String(buildNumber),
      bundleIdentifier: 'com.macrotracker.fitness',
      supportsTablet: false,
      infoPlist: {
        NSAppTransportSecurity: {
          NSAllowsLocalNetworking: true,
          NSExceptionDomains: Object.fromEntries(
            httpHosts.map((h) => [
              h,
              { NSIncludesSubdomains: true, NSExceptionAllowsInsecureHTTPLoads: true },
            ]),
          ),
        },
      },
    },
    android: {
      versionCode: buildNumber,
      adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#3f82f0' },
      package: 'com.macrotracker.fitness',
      // Expo's libraries ask for these; the app uses none of them. Library
      // photos come through the system picker (no storage access), there is no
      // push (no Firebase), no biometrics, no overlay and no launcher badge.
      blockedPermissions: [
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.DUMP',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.USE_BIOMETRIC',
        'android.permission.USE_FINGERPRINT',
        'android.permission.READ_APP_BADGE',
        'com.google.android.c2dm.permission.RECEIVE',
        'com.anddoes.launcher.permission.UPDATE_COUNT',
        'com.htc.launcher.permission.READ_SETTINGS',
        'com.htc.launcher.permission.UPDATE_SHORTCUT',
        'com.huawei.android.launcher.permission.CHANGE_BADGE',
        'com.huawei.android.launcher.permission.READ_SETTINGS',
        'com.huawei.android.launcher.permission.WRITE_SETTINGS',
        'com.majeur.launcher.permission.UPDATE_BADGE',
        'com.oppo.launcher.permission.READ_SETTINGS',
        'com.oppo.launcher.permission.WRITE_SETTINGS',
        'com.sec.android.provider.badge.permission.READ',
        'com.sec.android.provider.badge.permission.WRITE',
        'com.sonyericsson.home.permission.BROADCAST_BADGE',
        'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE',
        'me.everything.badger.permission.BADGE_COUNT_READ',
        'me.everything.badger.permission.BADGE_COUNT_WRITE',
      ],
    },
    plugins: [
      'expo-router',
      'expo-secure-store',
      'expo-notifications',
      [
        'expo-image-picker',
        {
          cameraPermission: 'The camera takes your progress photos.',
          photosPermission: 'Pick progress photos from your library.',
          microphonePermission: false,
        },
      ],
    ],
    experiments: { typedRoutes: true },
  });
