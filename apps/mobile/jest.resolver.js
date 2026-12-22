// packages/native-ui lists React Native and Expo for its own type checking.
// Its imports must load the app's copies, as Metro does (metro.config.js):
// two copies of a native package break its registered views and contexts.
const path = require('node:path');

const nativeUi = path.resolve(__dirname, '../../packages/native-ui') + path.sep;

module.exports = (request, options) => {
  const bare = !request.startsWith('.') && !path.isAbsolute(request);
  const basedir = bare && (options.basedir + path.sep).startsWith(nativeUi) ? __dirname : options.basedir;
  return options.defaultResolver(request, { ...options, basedir });
};
