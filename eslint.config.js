import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      'apps/api/drizzle/**',
      'apps/api/web/**',
      'packages/api-client/src/schema.d.ts',
      'apps/mobile/android/**',
      'apps/mobile/ios/**',
      'apps/mobile/.expo/**',
      'apps/mobile/expo-env.d.ts',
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
    files: ['apps/mobile/*.js'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // Metro bundles assets through `require` (fonts, images).
    files: ['apps/mobile/**/*.{ts,tsx}'],
    rules: { '@typescript-eslint/no-require-imports': ['error', { allow: ['/assets/'] }] },
  },
  {
    // Maestro runScript files: plain scripts with Maestro's globals and the -e variables.
    files: ['apps/mobile/.maestro/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        http: 'readonly',
        json: 'readonly',
        output: 'writable',
        MT_SERVER: 'readonly',
        MT_EMAIL: 'readonly',
        MT_PASSWORD: 'readonly',
      },
    },
  },
  {
    files: ['apps/mobile/__tests__/**'],
    languageOptions: { globals: { ...globals.jest } },
  },
  {
    files: ['apps/api/public/**/*.js', 'apps/web/src/**'],
    languageOptions: { globals: { ...globals.browser } },
  },
);
