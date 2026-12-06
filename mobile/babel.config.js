module.exports = function (api) {
  api.cache(true);
  // babel-preset-expo já inclui o plugin do react-native-worklets/reanimated.
  return { presets: ['babel-preset-expo'] };
};
