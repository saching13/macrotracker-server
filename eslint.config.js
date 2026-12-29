import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/dist-ios/**',
      '**/node_modules/**',
      '**/coverage/**',
      'apps/api/drizzle/**',
      'apps/api/web/**',
      'packages/api-client/src/schema.d.ts',
      'apps/mobile/android/**',
      'apps/mobile/ios/**',
      'apps/mobile/.expo/**',
      'apps/mobile/.maestro-out/**',
      'apps/mobile-macro/.maestro-out/**',
      'apps/mobile/expo-env.d.ts',
      'apps/mobile-macro/android/**',
      'apps/mobile-macro/ios/**',
      'apps/mobile-macro/.expo/**',
      'apps/mobile-macro/expo-env.d.ts',
      '**/playwright-report/**',
      '**/test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['scripts/**', 'apps/api/src/cli/**', 'apps/api/scripts/**', 'packages/*/scripts/**'],
    rules: { 'no-console': 'off' },
  },
  {
    // Metro, Babel and Jest load these as CommonJS.
    files: ['apps/mobile/*.js', 'apps/mobile-macro/*.js'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // Metro bundles assets through `require` (fonts, images, the USDA foods).
    files: ['apps/mobile/**/*.{ts,tsx}', 'apps/mobile-macro/**/*.{ts,tsx}'],
    rules: { '@typescript-eslint/no-require-imports': ['error', { allow: ['/assets/'] }] },
  },
  {
    // Maestro runScript files: plain scripts with Maestro's globals, the -e variables and
    // MAESTRO_-prefixed environment variables (the password: make mobile-e2e, macro-e2e-ios).
    files: ['apps/mobile/.maestro/**/*.js', 'apps/mobile-macro/.maestro/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        http: 'readonly',
        json: 'readonly',
        output: 'writable',
        MT_SERVER: 'readonly',
        MT_EMAIL: 'readonly',
        PLAN: 'readonly',
        MAESTRO_MT_PASSWORD: 'readonly',
      },
    },
  },
  {
    files: ['apps/mobile/__tests__/**', 'apps/mobile-macro/__tests__/**', 'apps/mobile-macro/jest/**'],
    languageOptions: { globals: { ...globals.jest } },
  },
  {
    files: ['apps/api/public/**/*.js', 'apps/web/src/**'],
    languageOptions: { globals: { ...globals.browser } },
  },
);
