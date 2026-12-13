import { fontFamily } from '@macrotracker/design-tokens';
import { type FontFamilyDefinition, useFonts } from 'expo-font';
import { Platform } from 'react-native';

/*
 * Figtree (SIL Open Font License, assets/fonts/OFL.txt), bundled so the app
 * never fetches fonts. The faces are static instances of google/fonts'
 * ofl/figtree/Figtree[wght].ttf (fontTools varLib.instancer), one per weight
 * the design tokens use: Android picks a face by `fontWeight` only among
 * faces declared in the same family.
 */
const figtree: FontFamilyDefinition = {
  fontFamily: fontFamily.name,
  fontDefinitions: [
    { path: require('../assets/fonts/Figtree-400.ttf'), weight: 400 },
    { path: require('../assets/fonts/Figtree-500.ttf'), weight: 500 },
    { path: require('../assets/fonts/Figtree-600.ttf'), weight: 600 },
    { path: require('../assets/fonts/Figtree-700.ttf'), weight: 700 },
  ],
};

/**
 * Android 9 and older (API < 29) load only a family's regular face, which
 * would flatten every weight to 400. There the family stays unregistered and
 * Android draws the unknown family with the system font at the right weight.
 */
const SUPPORTED = Platform.OS !== 'android' || Number(Platform.Version) >= 29;

/**
 * True once Figtree is loaded, or failed to. On failure, Android falls back
 * to the system font quietly; iOS also falls back, but a development build
 * logs "Unrecognized font family" for each style naming it.
 */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts(SUPPORTED ? [figtree] : []);
  return !SUPPORTED || loaded || error !== null;
}
