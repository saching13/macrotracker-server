/** A file Metro ships with the app (metro.config.js, `assetExts`): its asset number. */
declare module '*.sqlite' {
  const asset: number;
  export default asset;
}
