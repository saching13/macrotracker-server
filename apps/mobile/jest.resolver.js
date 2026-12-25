// packages/native-ui, mobile-core and mobile-photos list React Native and Expo for
// their own type checking. Their imports must load the app's copies, as Metro does (metro.config.js):
// two copies of a native package break its registered views and contexts.
const path = require('node:path');

const appPackages = ['native-ui', 'mobile-core', 'mobile-photos'].map(
  (p) => path.resolve(__dirname, '../../packages', p) + path.sep,
);

module.exports = (request, options) => {
  const bare = !request.startsWith('.') && !path.isAbsolute(request);
  const fromPackage = appPackages.some((dir) => (options.basedir + path.sep).startsWith(dir));
  const basedir = bare && fromPackage ? __dirname : options.basedir;
  return options.defaultResolver(request, { ...options, basedir });
};
