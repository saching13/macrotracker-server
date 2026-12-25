// Metro for the pnpm monorepo (pnpm's default isolated node_modules, no
// hoisting). Expo's defaults already detect the workspace; the settings below
// make that explicit and add what the workspace packages need.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// The local database's migrations import .sql files (inlined by Babel).
config.resolver.sourceExts = [...new Set([...config.resolver.sourceExts, 'sql'])];

// The USDA foods (assets/usda_foods.sqlite) ship as a file, not as code.
config.resolver.assetExts = [...new Set([...config.resolver.assetExts, 'sqlite'])];

// Watch packages/* so edits there hot-reload the app.
config.watchFolders = [...new Set([...(config.watchFolders ?? []), workspaceRoot])];
// The app's own node_modules first, then the workspace root's.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];
// @macrotracker/shared exports its TypeScript sources under `development`
// (its default export points at a dist/ build for the API's Node runtime).
config.resolver.unstable_conditionNames = [
  ...new Set([...(config.resolver.unstable_conditionNames ?? []), 'development']),
];

// packages/shared is written for Node's ESM resolution: `./units.js` in the
// source means `./units.ts`. Try the TypeScript file first for relative
// imports inside the workspace packages.
const packagesDir = path.join(workspaceRoot, 'packages') + path.sep;
// packages/native-ui, mobile-core and mobile-photos list React Native and Expo for
// their own type checking, but must use the app's copies: a second copy of a
// native package would register its views twice. Resolve their package imports
// as if they came from the app.
const appPackageDirs = ['native-ui', 'mobile-core', 'mobile-photos'].map(
  (p) => path.join(packagesDir, p) + path.sep,
);
const appOrigin = path.join(projectRoot, 'package.json');
const defaultResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = defaultResolve ?? context.resolveRequest;
  if (
    moduleName.startsWith('.') &&
    moduleName.endsWith('.js') &&
    context.originModulePath.startsWith(packagesDir)
  ) {
    try {
      return resolve(context, moduleName.slice(0, -3), platform);
    } catch {
      // Fall through: a real .js file.
    }
  }
  if (
    !moduleName.startsWith('.') &&
    !path.isAbsolute(moduleName) &&
    appPackageDirs.some((dir) => context.originModulePath.startsWith(dir))
  ) {
    return resolve({ ...context, originModulePath: appOrigin }, moduleName, platform);
  }
  return resolve(context, moduleName, platform);
};

module.exports = config;
