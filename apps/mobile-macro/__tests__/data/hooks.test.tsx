import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { SqliteStore } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';
import {
  useDiaryDay,
  useDiaryHours,
  useFavorites,
  useFoodSearch,
  useFoods,
  useRecentFoods,
  useRecipes,
  useTargets,
} from '../../src/data/hooks';
import { pickQuick } from '../../src/data/pick';
import {
  type Actions,
  MacroDataProvider,
  useActions,
  useDataState,
  useReferenceFoods,
} from '../../src/data/provider';
import { reference_foods } from '../../src/db/schema';
import { LogBasketProvider, useLogBasket, type LogBasket } from '../../src/log/basket';
import { SessionProvider } from '../../src/session';
import { macroDomain } from '../../src/sync/domain';
import { SyncProvider } from '../../src/sync/provider';
import { ACCOUNT, holdFoods, openDb, startSignedIn } from '../../test/app';
import { sampleRow } from '../../test/rows';

jest.mock(
  'expo-secure-store',
  () => jest.requireActual<{ secureStore: object }>('../../test/app').secureStore,
);
jest.mock('../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<{ openDb: () => unknown }>('../../test/app').openDb(),
}));
jest.mock('../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<{ bundledFoods: object }>('../../test/app').bundledFoods,
}));

const DAY = '2026-12-01';
const OTHER = '00000000-0000-4000-8000-000000000002';

const App = ({ children }: { children: ReactNode }) => (
  <SessionProvider>
    <SyncProvider>
      <MacroDataProvider>
        <LogBasketProvider>{children}</LogBasketProvider>
      </MacroDataProvider>
    </SyncProvider>
  </SessionProvider>
);

let actions: Actions;
let basket: LogBasket;
function Probe({ q = 'banana' }: { q?: string }) {
  actions = useActions();
  basket = useLogBasket();
  const list = (l: { name: string }[] | null | undefined) =>
    l === null || l === undefined ? 'null' : l.map((f) => f.name).join('|') || 'none';
  const day = useDiaryDay(DAY);
  const lines: Record<string, string> = {
    state: useDataState(),
    foods: useReferenceFoods(),
    day: list(day?.entries),
    kcal: String(day?.totals.kcal),
    targets: String(useTargets(DAY)?.kcal ?? null),
    mine: list(useFoods()),
    favorites: list(useFavorites()),
    recipes: list(useRecipes()),
    recent: list(useRecentFoods()?.map((r) => r.food)),
    search: list(useFoodSearch(q)?.foods),
    hours: Object.values(useDiaryHours()).join('-'),
    picked: String(basket.items.length),
  };
  return (
    <>
      {Object.entries(lines).map(([k, v]) => (
        <Text key={k} testID={k}>
          {v}
        </Text>
      ))}
    </>
  );
}
const shows = (id: string, text: string) =>
  waitFor(() => expect(screen.getByTestId(id)).toHaveTextContent(text));

let store: SqliteStore<SyncTable>;
beforeEach(async () => {
  global.fetch = jest.fn(() => Promise.reject(new TypeError('offline')));
  startSignedIn(true);
  const db = await openDb();
  store = new SqliteStore(db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  await store.reset();
});

it('shows what’s on the phone before the bundled foods are copied in, then those too', async () => {
  const go = holdFoods();
  await render(<Probe />, { wrapper: App });
  await shows('state', 'ready');
  expect(screen.getByTestId('foods')).toHaveTextContent('copying');
  expect(screen.getByTestId('day')).toHaveTextContent('none');
  expect(screen.getByTestId('search')).toHaveTextContent('none');
  go();
  await shows('foods', 'ready');
  await shows('search', 'Bananas, raw');
  expect((await openDb()).select().from(reference_foods).all()).toHaveLength(2);
});

it('every read follows edits', async () => {
  await render(<Probe />, { wrapper: App });
  await shows('state', 'ready');
  await shows('foods', 'ready');
  let id = '';
  await act(async () => {
    id = await actions.saveFood({
      name: 'Banana Bread',
      serving_qty: 100,
      serving_unit: 'g',
      kcal_per_serving: 300,
      protein_g: 5,
      carb_g: 50,
      fat_g: 9,
    });
    await actions.saveRecipe({ name: 'Toast', servings: 1, items: [{ food_id: id, quantity: 80 }] });
    await actions.toggleFavorite('u1');
    await actions.logFoods([pickQuick({ kcal: 120, protein_g: 0, carb_g: 0, fat_g: 0 })], { date: DAY });
    await actions.setDiaryHours({ from: 5, to: 23 });
  });
  await shows('mine', 'Banana Bread');
  await shows('recipes', 'Toast');
  await shows('favorites', 'Bananas, raw');
  await shows('search', 'Bananas, raw|Banana Bread');
  await shows('day', 'Quick Add');
  await shows('kcal', '120');
  await shows('hours', '5-23');
  await act(async () => {
    await actions.archiveFood(id);
    await actions.toggleFavorite('u1');
  });
  await shows('mine', 'none');
  await shows('favorites', 'none');
  await shows('search', 'Bananas, raw');
});

it('another account’s data is never shown, and shows once it’s gone', async () => {
  await store.write([{ table: 'log_entries', op: 'upsert', row: sampleRow('log_entries') }], {
    accountId: OTHER,
  });
  await render(<Probe />, { wrapper: App });
  await shows('state', 'other-account');
  expect(screen.getByTestId('day')).toHaveTextContent('null');
  await expect(actions.logFoods([pickQuick({ kcal: 1, protein_g: 0, carb_g: 0, fat_g: 0 })])).rejects.toThrow(
    'isn’t open',
  );
  expect(await store.rows('log_entries')).toHaveLength(1);
});

it('this account’s own data shows right away, offline', async () => {
  await store.write([{ table: 'log_entries', op: 'upsert', row: sampleRow('log_entries') }], {
    accountId: ACCOUNT,
  });
  await render(<Probe />, { wrapper: App });
  await shows('day', 'Unknown Food');
});

describe('the basket', () => {
  const quick = (kcal: number) => pickQuick({ kcal, protein_g: 0, carb_g: 0, fat_g: 0 });

  it('logs everything once, however often it’s tapped, and empties', async () => {
    await render(<Probe />, { wrapper: App });
    await shows('state', 'ready');
    const first = quick(100);
    await act(async () => {
      basket.add(first);
      basket.add(quick(200));
    });
    await shows('picked', '2');
    expect(basket.totals.kcal).toBe(300);
    await act(async () => basket.replace(first.key, quick(150)));
    expect(basket.items[0]).toMatchObject({ key: first.key, kcal: 150 });
    let ids: string[][] = [];
    await act(async () => {
      ids = await Promise.all([
        basket.log({ date: DAY, time: '09:00' }, [quick(50)]),
        basket.log({ date: DAY, time: '09:00' }),
      ]);
    });
    expect(ids.map((i) => i.length)).toEqual([3, 0]);
    await shows('kcal', '400');
    await shows('picked', '0');
  });

  it('keeps the picked foods when they couldn’t be logged', async () => {
    await render(<Probe />, { wrapper: App });
    await shows('state', 'ready');
    await act(async () => basket.add({ ...quick(1), kcal: Number.NaN }));
    await act(async () => {
      await expect(basket.log()).rejects.toThrow();
    });
    expect(basket.items).toHaveLength(1);
    expect(basket.logging).toBe(false);
  });
});
