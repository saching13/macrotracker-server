const preset = require('jest-expo/jest-preset');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  // The first render in a file loads much of React Native, seconds on a busy machine.
  testTimeout: 20_000,
  setupFilesAfterEnv: ['<rootDir>/jest/setup.ts'],
  testEnvironmentOptions: {
    ...preset.testEnvironmentOptions,
    // @macrotracker/shared's TypeScript sources (see metro.config.js).
    customExportConditions: [...(preset.testEnvironmentOptions?.customExportConditions ?? []), 'development'],
  },
  // The preset leaves packages as they are; these are ES modules only, which Jest can't load.
  transformIgnorePatterns: preset.transformIgnorePatterns.map((p) => p.replace('(.pnpm|', '(.pnpm|@noble|')),
  // packages/native-ui, mobile-core and mobile-photos use the app's copies of native packages.
  resolver: './jest.resolver.js',
  // packages/shared imports `./x.js` meaning `./x.ts` (Node ESM style).
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    // The bundled foods' file: an asset number, as Metro gives (tests that read it use test/db.ts).
    '\\.sqlite$': '<rootDir>/jest/asset.ts',
    // System menus, segmented controls, sliders and wheels: stand-ins a test can operate.
    '^@expo/ui/community/menu$': '<rootDir>/jest/expo-ui-menu.tsx',
    '^@expo/ui/community/segmented-control$': '<rootDir>/jest/expo-ui-segmented.tsx',
    '^@expo/ui/community/slider$': '<rootDir>/jest/expo-ui-slider.tsx',
    '^@expo/ui/community/picker$': '<rootDir>/jest/expo-ui-picker.tsx',
  },
};
