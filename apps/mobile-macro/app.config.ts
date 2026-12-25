import type { ConfigContext, ExpoConfig } from 'expo/config';
import { type ConfigPlugin, withAndroidManifest } from 'expo/config-plugins';

/*
 * The source of truth for the native projects: `expo prebuild` generates
 * android/ and ios/ from this file (they are not committed).
 *
 * Plain HTTP must keep working: a self-hosted server on a tailnet or LAN
 * often has no TLS (Tailscale's WireGuard already encrypts the hop).
 *
 * - iOS App Transport Security blocks plain HTTP by default, and
 *   `NSAllowsLocalNetworking` doesn't cover a tailnet `100.x` address (iOS
 *   counts only private ranges and `.local` names as local). The URL is typed
 *   in at sign-in, so as on Android it can't be scoped: `NSAllowsArbitraryLoads`
 *   allows it. iOS ignores that key when any other `NSAllows*` key is set, so
 *   it stands alone.
 * - Android blocks cleartext in release builds. The server URL is typed in at
 *   sign-in, so it can't be scoped to known hosts (network security configs
 *   match domains, not address ranges): `usesCleartextTraffic` allows it.
 */
/*
 * Release numbering. `version` is the user-facing version (bump it for a
 * release). The build number (Android `versionCode`, iOS `buildNumber`) must
 * only go up between installs of the same app: `make macro-ios` and
 * `make macro-apk-preview` pass the commit count of HEAD as `MT_BUILD_NUMBER`, and
 * the short commit as `MT_GIT_COMMIT` (shown under Settings › About). Builds
 * that don't (Metro, `expo export`) are build 1.
 */
const VERSION = '0.1.0';
const buildNumber = /^[1-9]\d{0,8}$/.test(process.env.MT_BUILD_NUMBER ?? '')
  ? Number(process.env.MT_BUILD_NUMBER)
  : 1;
const commit = /^[0-9a-f]{7,40}$/.test(process.env.MT_GIT_COMMIT ?? '') ? process.env.MT_GIT_COMMIT! : null;

/** Both plugins set iOS's one text for the camera. */
const CAMERA = 'Take progress photos, and scan the barcodes on packages to find the food.';

/*
 * Apple Health needs an entitlement that only Xcode's signing gives, also with
 * a free account; `make macro-ios` sets this. An app signed by SideStore can't
 * have it, so without this nothing in the build says Health.
 */
const health = process.env.MT_HEALTH === '1';

const withCleartextTraffic: ConfigPlugin = (config) =>
  withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application?.[0];
    if (app) app.$['android:usesCleartextTraffic'] = 'true';
    return c;
  });

export default ({ config }: ConfigContext): ExpoConfig =>
  withCleartextTraffic({
    ...config,
    name: 'MacroTracker',
    slug: 'macrotracker',
    scheme: 'mtmacro',
    version: VERSION,
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    // The current app's mark on blue instead of green, so the two can be told
    // apart while both are installed (scripts/gen-icons.py). No splash image (no
    // expo-splash-screen): a plain launch screen (Android 12+ shows the icon),
    // then the app's own loading orb.
    icon: './assets/icon.png',
    // Left out when unknown: Expo embeds a null here as {}.
    extra: { ...(commit ? { commit } : {}), ...(health ? { health } : {}) },
    ios: {
      buildNumber: String(buildNumber),
      bundleIdentifier: 'com.macrotracker.macro',
      supportsTablet: false,
      ...(health ? { entitlements: { 'com.apple.developer.healthkit': true } } : {}),
      infoPlist: {
        NSAppTransportSecurity: { NSAllowsArbitraryLoads: true },
        // iOS asks when the server is on the home network. Without this, the
        // question talks about Expo's developer tools.
        NSLocalNetworkUsageDescription: 'To reach your MacroTracker server when it’s on your home network.',
        ...(health
          ? {
              NSHealthShareUsageDescription:
                'Weigh-ins from your scale and other apps count in your weight trend.',
              NSHealthUpdateUsageDescription: 'The food and weigh-ins you log are saved in Apple Health.',
            }
          : {}),
      },
    },
    android: {
      versionCode: buildNumber,
      adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#3f82f0' },
      package: 'com.macrotracker.macro',
      // Expo's libraries ask for these; the app uses none of them. There is no
      // push, no biometrics, no overlay, no launcher badge, and the camera takes no sound. Photos come through the
      // system's picker, which needs no access to the library.
      blockedPermissions: [
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.DUMP',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.USE_BIOMETRIC',
        'android.permission.USE_FINGERPRINT',
        'android.permission.RECORD_AUDIO',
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
      ['expo-secure-store', { faceIDPermission: false }],
      // Reminders are made on the phone. With push, a free Apple account couldn't sign the app.
      [
        'expo-notifications',
        { enableRemoteNotifications: false, icon: './assets/adaptive-icon.png', color: '#3f82f0' },
      ],
      [
        'expo-camera',
        {
          cameraPermission: CAMERA,
          microphonePermission: false,
          recordAudioAndroid: false,
        },
      ],
      [
        'expo-image-picker',
        {
          cameraPermission: CAMERA,
          photosPermission: 'Choose progress photos.',
          microphonePermission: false,
        },
      ],
    ],
    experiments: { typedRoutes: true },
  });
