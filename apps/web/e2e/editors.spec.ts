import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { type Account, daysAgo, newAccount, signInAs } from './account';

/** The workout and routine editors: the keyboard, the menus, unsaved changes, and values that can't be read. */

interface Wire {
  title: string;
  exercises: {
    id: string;
    exercise_id: string;
    substituted_for: string | null;
    superset_group: number | null;
    sets: { type: string; weight_kg: number | null; reps: number | null; rpe: number | null }[];
  }[];
}

async function call<T>(request: APIRequestContext, a: Account, method: string, path: string, data?: unknown) {
  const res = await request.fetch(path, { method, headers: a.headers, data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return (res.status() === 204 ? null : await res.json()) as T;
}

/** An account with three exercises (Alpha, Beta, Gamma) in a workout and in a routine. */
async function setUp(page: Page, request: APIRequestContext) {
  const a = await newAccount(request);
  const names = ['Alpha', 'Beta', 'Gamma'].map((n) => `${n} ${a.email.slice(4, 10)}`);
  const ids = names.map(() => randomUUID());
  for (const [i, id] of ids.entries()) {
    await call(request, a, 'POST', '/fitness/v1/exercises', {
      id,
      title: names[i],
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'chest',
    });
  }
  const workout = randomUUID();
  const start = new Date(`${daysAgo(3)}T18:00:00`);
  await call(request, a, 'POST', '/fitness/v1/workouts', {
    id: workout,
    title: 'Three lifts',
    local_date: daysAgo(3),
    started_at: start.toISOString(),
    ended_at: new Date(start.getTime() + 3_600_000).toISOString(),
    exercises: ids.map((exercise_id) => ({
      exercise_id,
      sets: [
        { type: 'warmup', weight_kg: 40, reps: 10 },
        { type: 'normal', weight_kg: 80, reps: 5 },
        { type: 'normal', weight_kg: 82.5, reps: 4 },
      ],
    })),
  });
  const routine = randomUUID();
  await call(request, a, 'POST', '/fitness/v1/routines', {
    id: routine,
    title: 'Lift day',
    exercises: ids.map((exercise_id) => ({
      exercise_id,
      sets: [{ type: 'normal', weight_kg: 80, reps_min: 5, reps_max: 8 }],
    })),
  });
  await signInAs(page, a.email);
  const wire = () => call<Wire>(request, a, 'GET', `/fitness/v1/workouts/${workout}`);
  const wireRoutine = () => call<Wire>(request, a, 'GET', `/fitness/v1/routines/${routine}`);
  return { a, ids, names, workout, routine, wire, wireRoutine };
}

const open = async (page: Page, path: string) => {
  await page.waitForLoadState('networkidle');
  await page.goto(path);
};
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true });
const cancel = (page: Page) => page.getByRole('button', { name: 'Cancel', exact: true });
const question = (page: Page) => page.getByRole('alertdialog', { name: 'Discard Changes?' });

test('a workout logged with the keyboard alone', async ({ page, request }) => {
  const { names } = await setUp(page, request);
  await open(page, '/fitness/workouts/new');
  await page.getByLabel('Title').fill('By hand');
  await page.getByRole('button', { name: 'Add Exercise' }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Add Exercise' });
  await expect(sheet.getByLabel('Search exercises')).toBeFocused();
  await page.keyboard.type(names[0]!);
  await sheet.getByTestId('exercise-option').filter({ hasText: names[0]! }).press('Enter');
  // The new exercise's first number is next.
  await expect(page.getByLabel('Set 1 weight (kg)')).toBeFocused();
  await page.keyboard.type('70,5');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Set 1 reps')).toBeFocused();
  await page.keyboard.type('5');
  // Past RPE and RIR to Add Set, then on to the new set.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Add Set' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Set 2 weight (kg)')).toBeFocused();
  await expect(page.getByLabel('Set 2 weight (kg)')).toHaveValue('70,5');
  // Enter never saved.
  await expect(page).toHaveURL(/\/workouts\/new$/);
  await save(page).press('Enter');
  await expect(page.getByRole('heading', { name: 'By hand' })).toBeVisible();
  await expect(page.getByTestId('set-row')).toHaveCount(2);
  await expect(page.getByTestId('set-row').first()).toContainText('70.5 kg × 5');
});

test('unsaved changes: asked however the page is left, and never after Save', async ({ page, request }) => {
  const { workout } = await setUp(page, request);
  const path = `/fitness/workouts/${workout}`;
  const at = (p: string) => expect.poll(() => new URL(page.url()).pathname).toBe(p);
  await open(page, path);
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  // Nothing changed: nothing asked.
  await cancel(page).click();
  await at(path);
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Title').fill('Renamed');

  await cancel(page).click();
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Renamed');

  await page.goBack();
  await expect(question(page)).toBeVisible();
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  await at(`${path}/edit`);
  await expect(page.getByLabel('Title')).toHaveValue('Renamed');

  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Exercises' }).click();
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  await at(`${path}/edit`);

  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sign Out' }).click();
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Renamed');

  await save(page).click();
  await at(path);
  await expect(page.getByRole('heading', { name: 'Renamed' })).toBeVisible();
  await expect(question(page)).toHaveCount(0);

  // Discarding really leaves, and saves nothing.
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Title').fill('Thrown away');
  await page.goBack();
  await question(page).getByRole('button', { name: 'Discard' }).click();
  await at(path);
  await expect(page.getByRole('heading', { name: 'Renamed' })).toBeVisible();
});

test('a reload with unsaved changes asks in the browser’s own words', async ({ page, request }) => {
  const { workout } = await setUp(page, request);
  await open(page, `/fitness/workouts/${workout}/edit`);
  await page.getByLabel('Title').fill('Renamed');
  let asked = '';
  page.once('dialog', (d) => {
    asked = d.type();
    void d.accept();
  });
  await page.reload();
  expect(asked).toBe('beforeunload');
  await expect(page.getByLabel('Title')).toHaveValue('Three lifts');
});

test('the set and exercise menus of a workout', async ({ page, request }) => {
  const { ids, names, workout, wire } = await setUp(page, request);
  await open(page, `/fitness/workouts/${workout}/edit`);
  const ex = (n: number) => page.getByTestId('editor-exercise').nth(n);
  const choose = async (menu: string, item: string, n = 0) => {
    await ex(n)
      .getByRole('button', { name: `${menu} options` })
      .click();
    await page
      .getByRole(/^(Normal|Warm|Drop|Fail|Rest)/.test(item) ? 'menuitemradio' : 'menuitem', { name: item })
      .click();
  };
  // Warm-ups have their own names, so "Set 1" is the first working set.
  await expect(ex(0).getByLabel('Warm-up 1 weight (kg)')).toHaveValue('40');
  await expect(ex(0).getByLabel('Set 1 weight (kg)')).toHaveValue('80');
  await choose('Set 2', 'Drop Set');
  await choose('Drop Set 1', 'Copy Set');
  await expect(ex(0).getByLabel('Drop Set 2 weight (kg)')).toHaveValue('82.5');
  await choose('Warm-up 1', 'Delete Set');
  await expect(ex(0).getByLabel('Warm-up 1 weight (kg)')).toHaveCount(0);

  await choose(names[0]!, 'Superset with Next');
  await expect(page.getByRole('heading', { name: /Superset 1/ })).toHaveCount(2);
  await choose(names[2]!, 'Move Up', 2);
  await expect(ex(1).getByRole('heading')).toContainText(names[2]!);
  await choose(names[2]!, 'Remove', 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('editor-exercise')).toHaveCount(3);
  await choose(names[2]!, 'Swap', 1);
  const sheet = page.getByRole('dialog', { name: 'Swap Exercise' });
  await sheet.getByLabel('Search exercises').fill(names[1]!);
  await sheet.getByTestId('exercise-option').filter({ hasText: names[1]! }).click();
  await save(page).click();
  await expect(page.getByRole('heading', { name: 'Three lifts' })).toBeVisible();

  const w = await wire();
  expect(w.exercises.map((e) => e.exercise_id)).toEqual([ids[0], ids[1], ids[1]]);
  expect(w.exercises.map((e) => e.substituted_for)).toEqual([null, ids[2], null]);
  expect(w.exercises[0]!.superset_group).not.toBeNull();
  expect(w.exercises[2]!.superset_group).toBe(w.exercises[0]!.superset_group);
  expect(w.exercises[0]!.sets.map((s) => [s.type, s.weight_kg])).toEqual([
    ['normal', 80],
    ['dropset', 82.5],
    ['dropset', 82.5],
  ]);
});

test('a value that can’t be read is marked and never saved as empty', async ({ page, request }) => {
  const { workout, wire } = await setUp(page, request);
  await open(page, `/fitness/workouts/${workout}/edit`);
  const weight = page.getByTestId('editor-exercise').first().getByLabel('Set 1 weight (kg)');
  await weight.fill('8o');
  await expect(weight).toHaveAttribute('aria-invalid', 'true');
  await save(page).click();
  await expect(page.getByRole('alert')).toContainText('can’t be used');
  await expect(weight).toBeFocused();
  expect((await wire()).exercises[0]!.sets[1]!.weight_kg).toBe(80);
  await weight.fill('1,250');
  await expect(weight).not.toHaveAttribute('aria-invalid', 'true');
  await save(page).click();
  await expect(page.getByRole('heading', { name: 'Three lifts' })).toBeVisible();
  expect((await wire()).exercises[0]!.sets[1]!.weight_kg).toBe(1250);
});

test('a new workout replaces its editor in the history, and Cancel goes back where it was opened', async ({
  page,
  request,
}) => {
  const { routine } = await setUp(page, request);
  await open(page, '/fitness');
  await page.getByRole('link', { name: 'Start Lift day' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Lift day');
  await expect(page.getByTestId('editor-exercise')).toHaveCount(3);
  await cancel(page).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/fitness');
  await page.getByRole('link', { name: 'Start Lift day' }).click();
  // Reloaded from its address, it's the same page.
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(page.getByTestId('editor-exercise')).toHaveCount(3);
  expect(page.url()).toContain(routine);
  await save(page).click();
  await expect(page.getByRole('heading', { name: 'Lift day' })).toBeVisible();
  await page.goBack();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/fitness');
});

test('a routine: order, supersets, backups, progression and Delete', async ({ page, request }) => {
  const { a, ids, names, routine, wireRoutine } = await setUp(page, request);
  await open(page, `/fitness/routines/${routine}`);
  const ex = (n: number) => page.getByTestId('routine-exercise').nth(n);
  await ex(0)
    .getByRole('button', { name: `${names[0]} options` })
    .click();
  await page.getByRole('menuitem', { name: 'Move Down' }).click();
  await expect(ex(1).getByRole('heading')).toContainText(names[0]!);
  await ex(1).getByLabel('Rest').fill('90');
  await ex(1).getByRole('button', { name: 'Add Backup' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add a Backup' });
  await sheet.getByLabel('Search exercises').fill(names[2]!);
  await sheet.getByTestId('exercise-option').filter({ hasText: names[2]! }).click();
  await expect(ex(1).getByRole('button', { name: `Remove backup ${names[2]}` })).toBeVisible();
  await ex(1).getByLabel('Progression').selectOption('double');
  await ex(1).getByLabel('Increase By').fill('1,25');
  await ex(1).getByLabel('Set 1 reps from').fill('x');
  await save(page).click();
  await expect(page.getByRole('alert')).toContainText('can’t be used');
  // Fewer at most than at least.
  await ex(1).getByLabel('Set 1 reps from').fill('9');
  await expect(ex(1).getByLabel('Set 1 reps from')).toHaveAttribute('aria-invalid', 'true');
  await ex(1).getByLabel('Set 1 reps from').fill('6');
  await save(page).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
  const r = (await wireRoutine()) as Wire & {
    exercises: {
      alternates: string[];
      rest_seconds: number;
      progression: { rule: string; increment: number };
    }[];
  };
  expect(r.exercises.map((e) => e.exercise_id)).toEqual([ids[1], ids[0], ids[2]]);
  expect(r.exercises[1]).toMatchObject({
    alternates: [ids[2]],
    rest_seconds: 90,
    progression: { rule: 'double', increment: 1.25 },
    sets: [{ reps_min: 6, reps_max: 8, weight_kg: 80 }],
  });

  await open(page, `/fitness/routines/${routine}`);
  await page.getByLabel('Routine Name').fill('Never saved');
  await page.getByRole('button', { name: 'Delete Routine' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete Routine' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  const gone = await request.get(`/fitness/v1/routines/${routine}`, { headers: a.headers });
  expect(gone.status()).toBe(404);
});
