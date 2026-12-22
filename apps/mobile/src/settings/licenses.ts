/*
 * Settings › Licenses: what the app ships that others made, and on what
 * terms. A unit test checks every dependency in package.json is covered below.
 */

export interface LicenseEntry {
  title: string;
  license: string;
  detail: string;
  /** npm packages this entry covers (checked against package.json). */
  packages?: string[];
}

/** The app itself and the exercise data. */
export const PROJECT_LICENSES: LicenseEntry[] = [
  {
    title: 'MacroTracker',
    license: 'MIT License',
    detail: 'This app and its server. Source: github.com/saching13/macrotracker-server',
  },
  {
    title: 'free-exercise-db',
    license: 'The Unlicense (public domain)',
    detail:
      'The exercise catalog’s names, muscles and equipment, and its start and end position pictures, come from github.com/yuhonas/free-exercise-db. The pictures download from your server when shown; none are bundled. Pictures your server’s owner added carry their own license.',
  },
  {
    title: 'Body graph',
    license: 'MIT License',
    detail: 'Original art drawn for this app, part of MacroTracker.',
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
      '650 Industries, Inc. (Expo): the native modules for SQLite, secure storage, notifications, haptics and more.',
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
