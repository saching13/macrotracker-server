import { fontFamily } from '@macrotracker/design-tokens';
import { type FontFamilyDefinition, useFonts } from 'expo-font';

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

/** True once Figtree is loaded, or failed to (text then uses the system font). */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts([figtree]);
  return loaded || error !== null;
}
