import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { type Account, newAccount, signInAs } from './account';

/** Gyms: the list, and the editor's equipment, listed exercises, unreadable values and unsaved changes. */

interface Gym {
  id: string;
  name: string;
  unit: string;
  bars: { name: string; weight: number; exercise_ids: string[] }[];
  plates: { weight: number; unit: string; count: number }[];
  dumbbells: { min: number; max: number; step: number }[];
  kettlebells: number[];
  machines: {
    id: string;
    name: string;
    stack: number[];
    range: { min: number; max: number; step: number } | null;
    add_ons: number[];
    exercise_ids: string[];
  }[];
  notes: string | null;
}

async function call<T>(request: APIRequestContext, a: Account, method: string, path: string, data?: unknown) {
  const res = await request.fetch(path, { method, headers: a.headers, data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return (res.status() === 204 ? null : await res.json()) as T;
}

const pickKeys = (o: object, keys: string[]) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)));

const gymsOf = (request: APIRequestContext, a: Account) =>
  call<{ gyms: Gym[]; active_gym_id: string | null }>(request, a, 'GET', '/fitness/v1/gyms');

/** An account with one gym, signed in, on the gyms page. */
async function setUp(page: Page, request: APIRequestContext, gym: Record<string, unknown> = {}) {
  const a = await newAccount(request);
  const id = randomUUID();
  await call(request, a, 'POST', '/fitness/v1/gyms', {
    id,
    name: 'Garage',
    unit: 'kg',
    bars: [
      { name: 'Barbell', weight: 20 },
      { name: 'Trap bar', weight: 25 },
    ],
    plates: [
      { weight: 20, unit: 'kg', count: 4 },
      { weight: 1.25, unit: 'kg', count: 2 },
    ],
    active: true,
    ...gym,
  });
  await signInAs(page, a.email);
  await openGyms(page);
  const saved = async () => (await gymsOf(request, a)).gyms.find((g) => g.id === id);
  return { a, id, saved };
}

const openGyms = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness/gyms');
  await onList(page);
};
const onList = (page: Page) => expect(page.getByRole('heading', { level: 1, name: 'Gyms' })).toBeVisible();
const openGarage = async (page: Page) => {
  await page.getByRole('link', { name: /Garage/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Edit Gym' })).toBeVisible();
};
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const question = (page: Page) => page.getByRole('alertdialog', { name: 'Discard Changes?' });

test('a new gym from the starter one, with a plate and a machine of its own', async ({ page, request }) => {
  const a = await newAccount(request);
  await signInAs(page, a.email);
  await openGyms(page);
  await expect(page.getByText('No gyms yet.')).toBeVisible();
  await page.getByRole('link', { name: 'Add Gym' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New Gym' })).toBeVisible();
  // Untouched, it can be left without a question.
  await button(page, 'Cancel').click();
  await onList(page);
  await page.getByRole('link', { name: 'Add Gym' }).click();

  await field(page, 'Name').fill('Basement');
  await button(page, 'Remove plate 1').click();
  await expect(button(page, 'Remove plate 1')).toBeFocused();
  await expect(field(page, 'Plate 1 weight')).toHaveValue('20');
  await button(page, 'Add Plate').click();
  await expect(field(page, 'Plate 7 weight')).toBeFocused();
  await page.keyboard.type('0,5');
  await button(page, 'Remove dumbbells 1').click();
  await expect(button(page, 'Add Dumbbells')).toBeFocused();
  await field(page, 'Kettlebells').fill('8, 12 16');
  await button(page, 'Add Machine').click();
  await expect(field(page, 'Machine 1 name')).toBeFocused();
  await page.keyboard.type('Cable');
  await field(page, 'Machine 1 from').fill('5');
  await field(page, 'Machine 1 to').fill('100');
  await field(page, 'Machine 1 add-ons').fill('2.5');
  // Enter in a field doesn't save.
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/gyms\/new$/);
  await button(page, 'Save').click();
  await onList(page);
  await expect(page.getByRole('link', { name: /Basement.*20 kg bar.*1 machine.*Active/ })).toBeVisible();

  const { gyms, active_gym_id } = await gymsOf(request, a);
  expect(gyms).toHaveLength(1);
  const gym = gyms[0]!;
  expect(active_gym_id).toBe(gym.id);
  expect(gym.plates.map((p) => [p.weight, p.count])).toEqual([
    [20, 4],
    [15, 4],
    [10, 4],
    [5, 4],
    [2.5, 4],
    [1.25, 4],
    [0.5, 2],
  ]);
  expect(gym.dumbbells).toEqual([]);
  expect(gym.kettlebells).toEqual([8, 12, 16]);
  expect(gym.machines).toMatchObject([
    { name: 'Cable', range: { min: 5, max: 100, step: 5 }, stack: [], add_ons: [2.5] },
  ]);
});

test('a decimal comma is read; what can’t be read is marked and not saved', async ({ page, request }) => {
  const { a, id, saved } = await setUp(page, request, { notes: 'Behind the car' });
  await openGarage(page);
  const weight = field(page, 'Bar 1 weight');
  await weight.fill('2o');
  await expect(weight).toHaveAttribute('aria-invalid', 'true');
  await button(page, 'Save').click();
  await expect(page.getByRole('alert')).toHaveText('Bar 1: enter a number');
  await weight.fill('-5');
  await expect(weight).toHaveAttribute('aria-invalid', 'true');
  await button(page, 'Save').click();
  await expect(page.getByRole('alert')).toContainText('Bar 1');
  expect((await saved())!.bars[0]!.weight).toBe(20);

  await weight.fill('17,5');
  await expect(weight).not.toHaveAttribute('aria-invalid');
  await button(page, 'Add Plate').click();
  await button(page, 'Save').click();
  await expect(page.getByRole('alert')).toHaveText('Plate 3: enter a number');
  await expect(field(page, 'Plate 3 weight')).toHaveAttribute('aria-invalid', 'true');
  await button(page, 'Remove plate 3').click();
  await page.getByRole('switch', { name: 'Active Gym' }).click();
  await button(page, 'Save').click();
  await onList(page);
  await expect(page.getByRole('link', { name: /Garage.*17\.5 kg bar/ })).toBeVisible();
  await expect(page.getByText('Active', { exact: true })).toHaveCount(0);
  // The rest went back as it was.
  expect(await saved()).toMatchObject({
    id,
    bars: [
      { name: 'Barbell', weight: 17.5 },
      { name: 'Trap bar', weight: 25 },
    ],
    plates: [
      { weight: 20, unit: 'kg', count: 4 },
      { weight: 1.25, unit: 'kg', count: 2 },
    ],
    notes: 'Behind the car',
  });
  expect((await gymsOf(request, a)).active_gym_id).toBeNull();
});

test('renaming a gym changes nothing else in it', async ({ page, request }) => {
  const exercise = randomUUID();
  const { a, id, saved } = await setUp(page, request, {
    unit: 'lb',
    bars: [
      { name: 'Barbell', weight: 45 },
      { name: 'Trap bar', weight: 55.5, exercise_ids: ['Barbell_Squat'] },
    ],
    plates: [
      { weight: 45, unit: 'lb', count: 8 },
      { weight: 1.25, unit: 'kg', count: 2 },
    ],
    dumbbells: [
      { min: 5, max: 50, step: 5 },
      { min: 52.5, max: 52.5, step: 1 },
    ],
    kettlebells: [16, 24.5],
    machines: [
      { id: randomUUID(), name: 'Pins', stack: [10, 17.5, 32], range: null, add_ons: [2.5, 5] },
      {
        id: randomUUID(),
        name: 'Stack',
        stack: [],
        range: { min: 10, max: 200, step: 7.5 },
        add_ons: [],
        exercise_ids: [exercise],
      },
    ],
    notes: 'Behind the car',
  });
  const before = await saved();
  await openGarage(page);
  await field(page, 'Name').fill('Garage 2');
  await button(page, 'Save').click();
  await onList(page);
  const { rev: _r, updated_at: _u, ...after } = (await saved()) as Gym & Record<string, unknown>;
  expect(after).toEqual({ ...pickKeys(before!, Object.keys(after)), name: 'Garage 2' });
  expect((await gymsOf(request, a)).active_gym_id).toBe(id);
});

test('a gym is edited as the server has it now', async ({ page, request }) => {
  const { a, id } = await setUp(page, request);
  const { bars, plates, unit } = (await gymsOf(request, a)).gyms[0]! as Gym & Record<string, unknown>;
  await call(request, a, 'PUT', `/fitness/v1/gyms/${id}`, {
    name: 'Garage',
    unit,
    bars: [...bars, { name: 'Phone bar', weight: 10 }],
    plates,
    active: true,
  });
  await openGarage(page);
  await expect(field(page, 'Bar 3 name')).toHaveValue('Phone bar');
});

test('an exercise is listed on one bar or machine at a time', async ({ page, request }) => {
  const machine = randomUUID();
  const { a, saved } = await setUp(page, request, {
    machines: [{ id: machine, name: 'Sled', range: { min: 10, max: 100, step: 10 } }],
  });
  const ids = [randomUUID(), randomUUID()];
  const names = ['Carry', 'Shrug'].map((n) => `${n} ${a.email.slice(4, 10)}`);
  for (const [i, id] of ids.entries()) {
    await call(request, a, 'POST', '/fitness/v1/exercises', {
      id,
      title: names[i],
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'chest',
    });
  }
  await openGarage(page);
  const trapBar = page.getByRole('region', { name: 'Bar 2' });
  const sled = page.getByRole('region', { name: 'Sled' });
  const add = async (to: typeof trapBar, name: string) => {
    await to.getByRole('button', { name: 'Add Exercise' }).click();
    const sheet = page.getByRole('dialog', { name: 'List an Exercise' });
    await sheet.getByLabel('Search exercises').fill(name);
    await sheet.getByTestId('exercise-option').filter({ hasText: name }).click();
    await expect(sheet).toHaveCount(0);
    await expect(to.getByRole('button', { name: `Unlist ${name}` })).toBeVisible();
  };
  await add(trapBar, names[0]!);
  await add(trapBar, names[1]!);
  // Picking one that's already there keeps it.
  await add(trapBar, names[1]!);
  await add(sled, names[0]!);
  await expect(trapBar.getByText(names[0]!)).toHaveCount(0);
  await button(page, 'Save').click();
  await onList(page);
  let gym = (await saved())!;
  expect(gym.bars.map((b) => b.exercise_ids)).toEqual([[], [ids[1]]]);
  expect(gym.machines).toMatchObject([{ id: machine, exercise_ids: [ids[0]] }]);

  await openGarage(page);
  await sled.getByRole('button', { name: `Unlist ${names[0]}` }).click();
  await expect(sled.getByRole('button', { name: 'Add Exercise' })).toBeFocused();
  // Taking the first bar away leaves the other's exercises with it.
  await button(page, 'Remove Bar 1').click();
  await expect(button(page, 'Add Bar')).toBeFocused();
  await expect(field(page, 'Bar 1 name')).toHaveValue('Trap bar');
  await button(page, 'Save').click();
  await onList(page);
  gym = (await saved())!;
  expect(gym.bars).toEqual([{ name: 'Trap bar', weight: 25, exercise_ids: [ids[1]] }]);
  expect(gym.machines[0]!.exercise_ids).toEqual([]);
});

test('deleting a gym asks first, and nothing else', async ({ page, request }) => {
  const { a, saved } = await setUp(page, request);
  await openGarage(page);
  // An unsaved change isn't asked about when the whole gym goes.
  await field(page, 'Name').fill('Renamed');
  const alert = page.getByRole('alertdialog', { name: 'Delete “Garage”?' });
  await button(page, 'Delete Gym').click();
  await expect(alert).toContainText('Workouts done there are kept.');
  await alert.getByRole('button', { name: 'Cancel' }).click();
  await expect(field(page, 'Name')).toHaveValue('Renamed');
  expect((await saved())!.name).toBe('Garage');

  // An error from one goes away when the other starts.
  await field(page, 'Bar 1 weight').fill('x');
  await button(page, 'Save').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.route('**/fitness/v1/gyms/*', (r) =>
    r.request().method() === 'DELETE'
      ? r.fulfill({
          status: 500,
          json: { error: { code: 'internal', message: 'Something went wrong', request_id: 'x' } },
        })
      : r.fallback(),
  );
  await button(page, 'Delete Gym').click();
  await alert.getByRole('button', { name: 'Delete Gym' }).click();
  await expect(page.getByRole('alert')).toHaveText('Something went wrong');
  await page.unroute('**/fitness/v1/gyms/*');

  await button(page, 'Delete Gym').click();
  await alert.getByRole('button', { name: 'Delete Gym' }).click();
  await onList(page);
  await expect(page.getByText('No gyms yet.')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect((await gymsOf(request, a)).gyms).toEqual([]);
});

test('unsaved changes are asked about however the gym is left, and not after Save', async ({
  page,
  request,
}) => {
  const { id, saved } = await setUp(page, request);
  const at = (path: string) => expect.poll(() => new URL(page.url()).pathname).toBe(path);
  const editor = `/fitness/gyms/${id}`;
  await openGarage(page);
  await button(page, 'Cancel').click();
  await onList(page);
  await openGarage(page);
  await field(page, 'Name').fill('Shed');

  const stay = async () => {
    await question(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(question(page)).toHaveCount(0);
    await at(editor);
    await expect(field(page, 'Name')).toHaveValue('Shed');
  };
  await button(page, 'Cancel').click();
  await stay();
  await page.goBack();
  await stay();
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'History' }).click();
  await stay();

  await button(page, 'Save').click();
  await onList(page);
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Shed/ })).toBeVisible();
  expect((await saved())!.name).toBe('Shed');

  await page.getByRole('link', { name: /Shed/ }).click();
  await field(page, 'Name').fill('Thrown away');
  await button(page, 'Cancel').click();
  await question(page).getByRole('button', { name: 'Discard' }).click();
  await onList(page);
  expect((await saved())!.name).toBe('Shed');
});

test('a gym that isn’t there says so, with a way back', async ({ page, request }) => {
  await setUp(page, request);
  await page.waitForLoadState('networkidle');
  await page.goto(`/fitness/gyms/${randomUUID()}`);
  await expect(page.getByRole('alert')).toHaveText('No such gym.');
  await page.getByRole('main').getByRole('link', { name: 'Gyms' }).click();
  await onList(page);
});
