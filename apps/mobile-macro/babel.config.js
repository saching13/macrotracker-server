// Metro applies babel-preset-expo on its own; Jest (babel-jest) needs it spelled out.
// inline-import: the local database's migrations (src/db/migrations) import
// their .sql files as strings.
module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    plugins: [['inline-import', { extensions: ['.sql'] }]],
  };
};
