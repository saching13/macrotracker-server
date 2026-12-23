import type { SharedRecipe } from '@macrotracker/shared';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';
import { food_servings, foods, log_entries, recipe_items, recipes } from '../../src/db/schema';
import { openDb, startSignedIn } from '../../test/app';
import { doubleTap, sheetCount } from '../../test/kit';
import { sampleRow } from '../../test/rows';

/* The server's shared library, against a server that answers its addresses and no others. */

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
jest.mock('@macrotracker/native-ui', () => jest.requireActual<{ kit: object }>('../../test/kit').kit);

const shared = (n: number, over: Partial<SharedRecipe> = {}): SharedRecipe => ({
  id: `00000000-0000-4000-8000-0000000000b${n}`,
  name: `Recipe ${n}`,
  shared_by: 'Asha',
  servings: 4,
  total_weight_g: 800,
  total_kcal: 1600,
  total_protein_g: 80,
  total_carb_g: 200,
  total_fat_g: 50,
  ingredients: [
    {
      name: 'Lentils',
      quantity: 250,
      food: {
        id: 'x1',
        reference: false,
        name: 'Lentils',
        brand: null,
        serving_qty: 100,
        serving_unit: 'g',
        kcal_per_serving: 350,
        protein_g: 25,
        carb_g: 60,
        fat_g: 1,
        fiber_g: 10,
      },
    },
  ],
  version: 1,
  updated_at: '2026-12-01T00:00:00.000Z',
  mine: false,
  from_recipe_id: null,
  added_as: null,
  ...over,
});

class LibraryServer {
  recipes = [shared(1, { name: 'Dal' }), shared(2, { name: 'Soup', mine: true, from_recipe_id: 'r2' })];
  mode: 'ok' | 'offline' | 'broken' = 'ok';
  /** Set, answers wait for it. */
  hold: Promise<void> | null = null;
  calls: string[] = [];
  syncs = 0;

  async fetch(r: Request): Promise<Response> {
    const at = r.url.replace('http://100.64.0.7:8080', '');
    if (at.startsWith('/macro/v1/sync/')) {
      this.syncs++;
      throw new TypeError('offline');
    }
    this.calls.push(`${r.method} ${at}`);
    if (this.hold) await this.hold;
    if (this.mode === 'offline') throw new TypeError('Network request failed');
    if (this.mode === 'broken') return this.error(500, 'internal', 'Something went wrong');
    const [path, query = ''] = at.split('?') as [string, string?];
    const [, id, copy] = /^\/macro\/v1\/library(?:\/([^/]+))?(\/copy)?$/.exec(path) ?? [];
    if (!id && r.method === 'GET') {
      const q = /(?:^|&)q=([^&]*)/.exec(query)?.[1]?.toLowerCase() ?? '';
      const found = this.recipes.filter(
        (x) => x.name.toLowerCase().includes(q) && (!query.includes('mine=true') || x.mine),
      );
      return this.json({ recipes: found });
    }
    if (!id) {
      const { recipe_id } = (await r.json()) as { recipe_id: string };
      if (recipe_id === 'unsynced') return this.error(404, 'recipe_not_found', 'No such recipe');
      const made = shared(9, { name: 'Porridge', mine: true, from_recipe_id: recipe_id });
      this.recipes.push(made);
      return this.json(made);
    }
    const recipe = this.recipes.find((x) => x.id === id);
    if (!recipe) return this.error(404, 'shared_recipe_not_found', 'No such recipe in the library');
    if (copy) {
      recipe.added_as ??= 'copy-1';
      return this.json({ recipe_id: recipe.added_as, foods_created: 1 });
    }
    if (r.method === 'DELETE') {
      this.recipes = this.recipes.filter((x) => x !== recipe);
      return new Response(null, { status: 204 });
    }
    return this.json(recipe);
  }
  private json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  private error = (status: number, code: string, message: string) =>
    this.json({ error: { code, message, request_id: 'r' } }, status);
}
let server: LibraryServer;

type Button = { text?: string; onPress?: () => void };
let alert: jest.SpyInstance;
beforeEach(async () => {
  server = new LibraryServer();
  global.fetch = jest.fn((r: Request) => server.fetch(r)) as unknown as typeof fetch;
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  startSignedIn(true);
  const db = await openDb();
  for (const t of [foods, food_servings, log_entries, recipe_items, recipes]) db.delete(t).run();
});
afterEach(() => jest.restoreAllMocks());

const settle = () => act(async () => void (await jest.advanceTimersByTimeAsync(100)));
const open = async (url: string) => {
  await renderRouter('./app', { initialUrl: url });
  await settle();
};
const press = async (label: string | RegExp) => {
  await fireEvent.press(screen.getByLabelText(label));
  await settle();
};
const type = (label: string | RegExp, text: string) =>
  fireEvent.changeText(screen.getByLabelText(label), text);
const answer = async (text: string) => {
  const buttons = alert.mock.lastCall![2] as Button[];
  await act(async () => buttons.find((b) => b.text === text)!.onPress!());
  await settle();
};
const calls = (what: string) => server.calls.filter((c) => c.startsWith(what));
const DAL = 'Dal, Shared by Asha · 400 kcal per serving';

it('lists what’s shared, and opens one with its ingredients', async () => {
  await open('/library');
  expect(screen.getByLabelText('Soup, Shared by you · 400 kcal per serving')).toBeTruthy();
  const sheets = sheetCount();
  await press(DAL);
  expect(screen).toHavePathname(`/library/${shared(1).id}`);
  expect(sheetCount()).toBe(sheets); // pushed inside the library's sheet
  expect(screen.getByLabelText('Protein: 20 g')).toBeTruthy();
  expect(screen.getByLabelText('Lentils: 250 g')).toBeTruthy();
  expect(screen.getByText('Shared by Asha · 4 servings · 800 g')).toBeTruthy();
});

it('searches once typing stops, and says when nothing matches', async () => {
  await open('/library');
  const before = server.calls.length;
  await type('Recipes and People', 'd');
  await type('Recipes and People', 'da');
  await act(async () => void (await jest.advanceTimersByTimeAsync(400)));
  expect(server.calls.slice(before)).toEqual(['GET /macro/v1/library?limit=100&q=da']);
  expect(screen.queryByLabelText(/^Soup/)).toBeNull();
  await type('Recipes and People', 'zzz');
  await act(async () => void (await jest.advanceTimersByTimeAsync(400)));
  expect(screen.getByText('No recipes match.')).toBeTruthy();
});

it('empty, says nobody has shared one', async () => {
  server.recipes = [];
  await open('/library');
  expect(screen.getByText('Nobody has shared a recipe yet.')).toBeTruthy();
});

it.each([
  ['offline', /can’t be reached/],
  ['broken', /had a problem \(500\)/],
] as const)('%s, says so, and Try Again works', async (mode, message) => {
  server.mode = mode;
  await open('/library');
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  server.mode = 'ok';
  await press('Try Again');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByLabelText(DAL)).toBeTruthy();
});

it('a link to one recipe loads it, or says it’s gone', async () => {
  server.mode = 'offline';
  await open(`/library/${shared(1).id}`);
  expect(screen.getByRole('alert')).toHaveTextContent(/can’t be reached/);
  server.mode = 'ok';
  server.recipes = [];
  await press('Try Again');
  expect(screen.getByRole('alert')).toHaveTextContent('This recipe isn’t in the library anymore.');
});

it('a double tap adds once; it shows as added at once, and sync is asked to bring it', async () => {
  await open('/library');
  await press(DAL);
  const syncs = server.syncs;
  let go = () => undefined as void;
  server.hold = new Promise((resolve) => (go = resolve));
  await act(async () => doubleTap(screen.getByLabelText('Add to My Recipes')));
  await settle();
  expect(screen.getByLabelText('Adding…').props.accessibilityState.disabled).toBe(true);
  await act(async () => go());
  await settle();
  expect(calls('POST')).toEqual([`POST /macro/v1/library/${shared(1).id}/copy`]);
  expect(screen.getByLabelText('Added to My Recipes')).toBeTruthy();
  expect(screen.queryByLabelText('Add Again')).toBeNull();
  expect(server.syncs).toBeGreaterThan(syncs);
  // The list behind knows too, without asking.
  const asked = calls('GET').length;
  await act(async () => router.back());
  expect(screen.getByLabelText(`${DAL} · Added`)).toBeTruthy();
  expect(calls('GET')).toHaveLength(asked);
});

it('adding while offline says so, and the same button tries again', async () => {
  await open('/library');
  await press(DAL);
  server.mode = 'offline';
  await press('Add to My Recipes');
  expect(screen.getByRole('alert')).toHaveTextContent(/can’t be reached/);
  server.mode = 'ok';
  await press('Try Again');
  expect(screen.getByLabelText('Added to My Recipes')).toBeTruthy();
});

it('one added earlier can be added again, which says when nothing is new', async () => {
  server.recipes = [shared(1, { name: 'Dal', added_as: 'copy-0' })];
  await open(`/library/${shared(1).id}`);
  await press('Add Again');
  expect(screen.getByText('You already have this version.')).toBeTruthy();
});

it('takes back one’s own after asking, and the list loses it', async () => {
  await open('/library');
  await press(/^Soup/);
  expect(screen.queryByLabelText('Add to My Recipes')).toBeNull();
  await press('Remove From Library');
  await answer('Cancel');
  expect(calls('DELETE')).toEqual([]);
  await press('Remove From Library');
  await answer('Remove From Library');
  expect(screen).toHavePathname('/library');
  expect(calls('DELETE')).toHaveLength(1);
  expect(screen.queryByLabelText(/^Soup/)).toBeNull();
});

describe('sharing', () => {
  const recipe = async (id: string, name: string) =>
    void (await openDb())
      .insert(recipes)
      .values(sampleRow('recipes', { id, name }) as never)
      .run();

  it('shares one, which joins the library', async () => {
    await recipe('r1', 'Porridge');
    await recipe('r2', 'Soup');
    await open('/library');
    await press('Share a Recipe');
    expect(screen.getByLabelText('Soup: Shared')).toBeTruthy();
    expect(screen.getAllByLabelText('Update Shared Copy')).toHaveLength(1);
    await press('Share With Everyone');
    expect(screen.getByLabelText('Porridge: Shared')).toBeTruthy();
    await act(async () => router.back());
    expect(screen.getByLabelText(/^Porridge, Shared by you/)).toBeTruthy();
  });

  it('says when a recipe hasn’t reached the server', async () => {
    await recipe('unsynced', 'New One');
    await open('/library/share');
    await press('Share With Everyone');
    expect(screen.getByRole('alert')).toHaveTextContent(/hasn’t synced to the server yet/);
  });

  it('waits for changes that haven’t synced, so the library doesn’t get an older version', async () => {
    await open('/recipes/new/edit');
    // Made here, with the sync addresses out of reach.
    await type('Name', 'Fresh');
    await press('Add Ingredient');
    await type('Search Foods', 'banana');
    await settle();
    await press(/^Bananas, raw/);
    await press('Add');
    await press('Save');
    await act(async () => router.push('/library/share'));
    await settle();
    await press('Share With Everyone');
    expect(screen.getByRole('alert')).toHaveTextContent(/still syncing/);
    expect(calls('POST')).toEqual([]);
  });

  it('without a connection, doesn’t guess what’s shared', async () => {
    await recipe('r1', 'Porridge');
    server.mode = 'offline';
    await open('/library/share');
    expect(screen.getByRole('alert')).toHaveTextContent(/can’t be reached/);
    expect(screen.queryByLabelText(/^Porridge/)).toBeNull();
    server.mode = 'ok';
    await press('Try Again');
    expect(screen.getByLabelText('Porridge')).toBeTruthy();
  });

  it('with none, says so', async () => {
    await open('/library/share');
    expect(screen.getByText('You have no recipes yet.')).toBeTruthy();
  });
});
