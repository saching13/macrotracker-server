/*
 * Settings › About and Licenses: what the app ships or shows that others made,
 * and on what terms. A unit test checks every dependency in package.json is
 * covered below.
 */

export interface LicenseEntry {
  title: string;
  license: string;
  detail: string;
  /** A page about it, opened by tapping. */
  url?: string;
  /** npm packages this entry covers (checked against package.json). */
  packages?: string[];
}

/** Where the food data comes from. */
export const FOOD_LICENSES: LicenseEntry[] = [
  {
    title: 'Open Food Facts',
    license: 'Open Database License (ODbL) 1.0',
    detail:
      'Online search and barcodes: © Open Food Facts contributors. Individual contents are under the Database Contents License (DbCL) 1.0. openfoodfacts.org',
    url: 'https://openfoodfacts.org',
  },
  {
    title: 'USDA FoodData Central',
    license: 'Public domain (CC0 1.0)',
    detail:
      'The foods inside the app (SR Legacy, 2018): U.S. Department of Agriculture, Agricultural Research Service. fdc.nal.usda.gov',
    url: 'https://fdc.nal.usda.gov',
  },
];

export const PROJECT_LICENSES: LicenseEntry[] = [
  {
    title: 'MacroTracker',
    license: 'MIT License',
    detail: 'This app and its server. Source: github.com/saching13/macrotracker-server',
    url: 'https://github.com/saching13/macrotracker-server',
  },
];

/** Open-source libraries inside the app, grouped. */
export const LIBRARY_LICENSES: LicenseEntry[] = [
  {
    title: 'React Native and React',
    license: 'MIT License',
    detail: 'Meta Platforms, Inc. and affiliates; includes the Hermes JavaScript engine (MIT).',
    packages: ['react-native', 'react', 'react-dom'],
  },
  {
    title: 'Expo SDK and Expo Router',
    license: 'MIT License',
    detail:
      '650 Industries, Inc. (Expo): the native modules for SQLite, secure storage, notifications, the camera and more.',
    packages: ['expo', 'expo-*', '@expo/log-box', '@expo/metro-runtime', '@expo/ui'],
  },
  {
    title: 'Material Symbols',
    license: 'Apache License 2.0',
    detail: 'Google: the icons on Android, inside expo-symbols.',
  },
  {
    title: 'React Native Screens, Safe Area Context, SVG',
    license: 'MIT License',
    detail: 'Software Mansion, Th3rdwave and the react-native-svg authors.',
    packages: ['react-native-screens', 'react-native-safe-area-context', 'react-native-svg'],
  },
  {
    title: 'React Native View Shot',
    license: 'MIT License',
    detail: 'Gaëtan Renaudeau: makes the picture of a shared comparison.',
    packages: ['react-native-view-shot'],
  },
  {
    title: 'fflate',
    license: 'MIT License',
    detail: 'Arjun Barrett: opens and makes compressed files.',
    packages: ['fflate'],
  },
  {
    title: 'noble-hashes and noble-ciphers',
    license: 'MIT License',
    detail: 'Paul Miller: the encryption of a file with a password.',
    packages: ['@noble/hashes', '@noble/ciphers'],
  },
  {
    title: 'Drizzle ORM',
    license: 'Apache License 2.0',
    detail: 'Drizzle Team: the local database’s schema and queries.',
    packages: ['drizzle-orm'],
  },
  {
    title: 'SQLite',
    license: 'Public domain',
    detail: 'The local database engine, inside expo-sqlite.',
  },
  {
    title: 'Zod and openapi-fetch',
    license: 'MIT License',
    detail: 'Validation and the typed API client, shared with the web app.',
  },
];
