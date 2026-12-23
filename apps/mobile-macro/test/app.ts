import { sqliteFile, testDb, type TestDb } from './db';

/*
 * For tests of the whole app: the real providers, session and sync engine,
 * over sql.js, a secure store in memory, and a server that's offline until a
 * test says otherwise. Each test file mocks the native edges with these:
 *
 *   jest.mock('expo-secure-store', () => jest.requireActual('../../test/app').secureStore);
 *   jest.mock('../../src/db/client', () => ({ openMacroDb: () => jest.requireActual('../../test/app').openDb() }));
 *   jest.mock('../../src/db/bundled-foods', () => ({ bundledFoods: jest.requireActual('../../test/app').bundledFoods }));
 */

const saved = new Map<string, string>();
export const secureStore = {
  getItemAsync: (k: string) => Promise.resolve(saved.get(k) ?? null),
  setItemAsync: (k: string, v: string) => Promise.resolve(void saved.set(k, v)),
  deleteItemAsync: (k: string) => Promise.resolve(void saved.delete(k)),
};

export const ACCOUNT = '00000000-0000-4000-8000-000000000001';

/** Signed in (to this account), or with nothing saved. */
export function startSignedIn(on: boolean, userId = ACCOUNT): void {
  saved.clear();
  if (!on) return;
  saved.set('mtmacro.server_url', 'http://100.64.0.7:8080');
  saved.set(
    'mtmacro.session',
    JSON.stringify({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() / 1000 + 3600,
      email: 'me@example.com',
      userId,
    }),
  );
}

/** One database for the file, as the app has one for its life. */
let db: Promise<TestDb> | null = null;
export const openDb = () => (db ??= testDb());

/** Two foods in place of USDA's thousands. */
let hold: Promise<void> = Promise.resolve();
/** Keeps the copy of the bundled foods waiting until the returned function is called. */
export function holdFoods(): () => void {
  let go = () => undefined as void;
  hold = new Promise((resolve) => (go = resolve));
  return () => go();
}
export const bundledFoods = {
  version: 'test',
  rows: 2,
  async open(): Promise<string> {
    await hold;
    const { db: file, path } = await sqliteFile();
    const extra = [
      'brand',
      'barcode',
      'fiber_g',
      'saturated_fat_g',
      'trans_fat_g',
      'cholesterol_mg',
      'sodium_mg',
      'sugar_g',
      'nutrients',
    ];
    file.run(
      `create table foods as select 'u1' as id, 'Bananas, raw' as name, 100 as serving_qty, 'g' as serving_unit,
        89 as kcal_per_serving, 1 as protein_g, 23 as carb_g, 0 as fat_g, 'usda' as source,
        ${extra.map((c) => `null as ${c}`).join()}`,
    );
    file.run(`insert into foods select * from foods`);
    file.run(`update foods set id = 'u2', name = 'Whole milk' where rowid = 2`);
    return path;
  },
};
