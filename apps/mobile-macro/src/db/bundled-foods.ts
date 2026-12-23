import { Asset } from 'expo-asset';
import manifest from '../../assets/usda_foods.json';
import file from '../../assets/usda_foods.sqlite';

/** The USDA foods the app ships (assets/, made by `make usda-foods`). */
export const bundledFoods = {
  version: manifest.sha256,
  rows: manifest.rows,
  /** Its path on the phone, as SQLite wants it. */
  async open(): Promise<string> {
    const asset = await Asset.fromModule(file).downloadAsync();
    if (!asset.localUri) throw new Error('The bundled foods file is missing');
    return decodeURIComponent(asset.localUri.replace(/^file:\/\//, ''));
  },
};
