const preset = require('jest-expo/jest-preset');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  testEnvironmentOptions: {
    ...preset.testEnvironmentOptions,
    // @macrotracker/shared's TypeScript sources (see metro.config.js).
    customExportConditions: [...(preset.testEnvironmentOptions?.customExportConditions ?? []), 'development'],
  },
  // packages/native-ui uses the app's copies of native packages.
  resolver: './jest.resolver.js',
  // packages/shared imports `./x.js` meaning `./x.ts` (Node ESM style).
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    // System menus and segmented controls: stand-ins that render their items.
    '^@expo/ui/community/menu$': '<rootDir>/jest/expo-ui-menu.tsx',
    '^@expo/ui/community/segmented-control$': '<rootDir>/jest/expo-ui-segmented.tsx',
  },
};
