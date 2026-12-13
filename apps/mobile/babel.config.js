// Metro applies babel-preset-expo on its own; Jest (babel-jest) needs it spelled out.
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'] };
};
