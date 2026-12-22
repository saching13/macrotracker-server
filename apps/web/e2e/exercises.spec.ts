import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { type Account, daysAgo, newAccount, signInAs } from './account';

/** Exercises: the list with its filters, an exercise beside it on a wide window, and your own exercises. */
const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
const BENCH_TITLE = 'Barbell Bench Press - Medium Grip';

const WIDE = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

const rows = (page: Page) => page.getByTestId('exercise-row');
const pane = (page: Page) => page.getByRole('region', { name: 'Exercise', exact: true });
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });
const search = (page: Page) => page.getByRole('main').getByLabel('Search exercises');
const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const view = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Which exercises' }).getByRole('button', { name });
const pick = async (page: Page, item: string) => {
  await page.getByRole('button', { name: 'Exercise options' }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
};

async function send(
  request: APIRequestContext,
  { headers }: Account,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  data?: unknown,
) {
  const res = await request.fetch(`/fitness/v1${path}`, { method, headers, data });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res;
}

async function addExercise(
  request: APIRequestContext,
  account: Account,
  title: string,
  fields: Record<string, unknown> = {},
) {
  const id = randomUUID();
  await send(request, account, 'POST', '/exercises', {
    id,
    title,
    type: 'weight_reps',
    equipment: 'barbell',
    primary_muscle: 'chest',
    ...fields,
  });
  return id;
}

async function addWorkout(
  request: APIRequestContext,
  account: Account,
  title: string,
  date: string,
  exercise_id: string,
  sets: Record<string, unknown>[],
) {
  const id = randomUUID();
  const start = new Date(`${date}T07:00:00`);
  await send(request, account, 'POST', '/workouts', {
    id,
    title,
    local_date: date,
    started_at: start.toISOString(),
    ended_at: new Date(start.getTime() + 45 * 60_000).toISOString(),
    exercises: [{ exercise_id, sets: sets.map((s) => ({ type: 'normal', ...s })) }],
  });
  return id;
}

const stored = async (request: APIRequestContext, account: Account, id: string) =>
  (await (await send(request, account, 'GET', `/exercises/${id}`)).json()) as Record<string, unknown>;

/** Signs in, then opens the page once nothing is being fetched. */
async function openAs(page: Page, account: Account, path: string) {
  await signInAs(page, account.email);
  await page.waitForLoadState('networkidle');
  await page.goto(path);
}

const refuse = (message: string) => ({
  status: 400,
  json: { error: { code: 'x', message, request_id: 'x' } },
});

test('the list: your own first, search, filters, Custom and Archived', async ({ page, request }) => {
  const account = await newAccount(request);
  await addExercise(request, account, 'Zottman Press');
  const old = await addExercise(request, account, 'Zottman Row', { primary_muscle: 'lats' });
  await send(request, account, 'DELETE', `/exercises/${old}`);
  // A catalog exercise late in the alphabet, archived too.
  await send(request, account, 'DELETE', '/exercises/Wide-Grip_Lat_Pulldown');
  await openAs(page, account, '/fitness/exercises');

  await expect(h1(page)).toHaveText('Exercises');
  await expect(rows(page).first()).toContainText('Zottman Press');
  await expect(rows(page).first()).toContainText('Chest · Barbell');
  await expect(section(page, 'My Exercises').getByRole('link')).toHaveCount(1);
  await expect(section(page, 'All Exercises').getByRole('link').first()).toBeVisible();
  await expect(rows(page).filter({ hasText: 'Zottman Row' })).toHaveCount(0);

  const count = page.getByTestId('exercise-count');
  await expect(count).toHaveAttribute('role', 'status');
  await expect(count).toHaveText(/^First \d+ exercises$/);

  await search(page).fill('zottman');
  await expect(count).toHaveText(/^\d+ exercises?$/);
  await expect(rows(page).first()).toContainText('Zottman Press');
  await page.getByLabel('Muscle').selectOption('chest');
  await page.getByLabel('Equipment').selectOption('barbell');
  await expect(count).toHaveText('1 exercise · Chest · Barbell');
  await search(page).fill('no such thing');
  await expect(page.getByText('No exercises match.')).toBeVisible();
  await expect(count).toHaveText('0 exercises · Chest · Barbell');

  await search(page).fill('');
  await page.getByLabel('Muscle').selectOption('');
  await page.getByLabel('Equipment').selectOption('');
  await view(page, 'Custom').click();
  await expect(view(page, 'Custom')).toHaveAttribute('aria-pressed', 'true');
  await expect(count).toHaveText('1 exercise · Custom');
  await view(page, 'Archived').click();
  await expect(count).toHaveText('2 exercises · Archived');
  await expect(rows(page).filter({ hasText: 'Zottman Row' })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: 'Wide-Grip Lat Pulldown' })).toHaveCount(1);
});

test('the rest of a long list can be shown, and a failed load keeps what’s there', async ({
  page,
  request,
}) => {
  const account = await newAccount(request);
  await openAs(page, account, '/fitness/exercises');
  await expect(rows(page)).toHaveCount(100);
  let fail = true;
  await page.route(
    (u) => u.pathname === '/fitness/v1/exercises' && u.searchParams.get('limit') === '201',
    (r) => (fail ? r.fulfill(refuse('Not now')) : r.continue()),
  );
  const more = page.getByRole('button', { name: 'Show More' });
  await more.click();
  await expect(page.getByRole('alert')).toHaveText('Not now');
  await expect(rows(page).nth(99)).toBeAttached();
  fail = false;
  await more.click();
  await expect(rows(page)).toHaveCount(200);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('exercise-count')).toHaveText('First 200 exercises');
});

test('no exercises of your own, and none archived', async ({ page, request }) => {
  await openAs(page, await newAccount(request), '/fitness/exercises');
  await expect(rows(page).first()).toBeVisible();
  await expect(section(page, 'My Exercises')).toHaveCount(0);
  await view(page, 'Custom').click();
  await expect(page.getByText('No exercises of your own yet.')).toBeVisible();
  await view(page, 'Archived').click();
  await expect(page.getByText('No archived exercises.')).toBeVisible();
});

test('from 1,200 px the exercise is beside the list', async ({ page, request }) => {
  const account = await newAccount(request);
  await addExercise(request, account, 'Paused Press');
  await page.setViewportSize(WIDE);
  await openAs(page, account, '/fitness/exercises');
  await expect(rows(page)).toHaveCount(101);
  await expect(page.getByText('Choose an exercise')).toBeVisible();
  await expect(rows(page).first()).not.toHaveAttribute('aria-current', 'page');

  await page.getByLabel('Muscle').selectOption('chest');
  await expect(page.getByTestId('exercise-count')).toContainText('· Chest');
  const row = rows(page).nth(30);
  await row.scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  const title = (await row.locator('.row-text > span').first().textContent())!;
  await row.click();
  await expect(pane(page).getByRole('heading', { level: 2, name: title, exact: true })).toBeInViewport();
  await expect(row).toHaveAttribute('aria-current', 'page');
  await expect(h1(page)).toHaveText('Exercises');
  await expect(page.getByLabel('Muscle')).toHaveValue('chest');
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);

  // Narrower: just the exercise, and Back to the same list.
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(h1(page)).toHaveText(title);
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole('main').getByRole('link', { name: 'Exercises' }).click();
  await expect(page.getByLabel('Muscle')).toHaveValue('chest');
});

test('on a phone the filters survive opening an exercise, and a workout from it', async ({
  page,
  request,
}) => {
  const account = await newAccount(request);
  const id = await addExercise(request, account, 'Paused Press');
  await addExercise(request, account, 'Paused Squat', { primary_muscle: 'quadriceps' });
  await addWorkout(request, account, 'Push Day', daysAgo(1), id, [{ weight_kg: 60, reps: 5 }]);
  await page.setViewportSize(PHONE);
  await openAs(page, account, '/fitness/exercises');
  await search(page).fill('paused');
  await view(page, 'Custom').click();
  await expect(rows(page)).toHaveCount(2);
  await rows(page).filter({ hasText: 'Paused Press' }).click();
  await expect(h1(page)).toHaveText('Paused Press');
  await page.getByTestId('record').first().click();
  await expect(h1(page)).toHaveText('Push Day');
  await page.goBack();
  await expect(h1(page)).toHaveText('Paused Press');
  await page.goBack();
  await expect(search(page)).toHaveValue('paused');
  await expect(view(page, 'Custom')).toHaveAttribute('aria-pressed', 'true');
  await expect(rows(page)).toHaveCount(2);
});

test('a new exercise, which isn’t dropped without asking', async ({ page, request }) => {
  const account = await newAccount(request);
  await openAs(page, account, '/fitness');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Exercises' }).click();
  await search(page).fill('something else');
  const add = page.getByRole('button', { name: 'New Exercise' });
  const sheet = page.getByRole('dialog', { name: 'New Exercise' });
  const ask = page.getByRole('alertdialog', { name: 'Discard Changes?' });

  // Nothing typed: closes at once.
  await add.click();
  await expect(sheet.getByLabel('Name', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(add).toBeFocused();

  await add.click();
  await expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
  await sheet.getByLabel('Name', { exact: true }).fill('Landmine Press');
  await page.keyboard.press('Escape');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet.getByLabel('Name', { exact: true })).toHaveValue('Landmine Press');
  // The backdrop and the browser's Back ask too.
  await page.mouse.click(5, 5);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await page.goBack();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/fitness\/exercises$/);

  await sheet.getByLabel('How It’s Logged').selectOption('weight_reps');
  await sheet.getByLabel('Equipment').selectOption('other');
  await sheet.getByLabel('Main Muscle').selectOption('shoulders');
  await sheet.getByRole('checkbox', { name: 'Triceps' }).check();
  await expect(sheet.getByRole('checkbox', { name: 'Shoulders' })).toHaveCount(0);

  // A failed save keeps the form.
  await page.route('**/fitness/v1/exercises', (r) =>
    r.request().method() === 'POST' ? r.fulfill(refuse('Not now')) : r.continue(),
  );
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Not now');
  await page.unroute('**/fitness/v1/exercises');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toHaveCount(0);

  // The filters would have hidden it.
  await expect(search(page)).toHaveValue('');
  await expect(rows(page).first()).toContainText('Landmine Press');
  const { exercises } = (await (await send(request, account, 'GET', '/exercises?custom=true')).json()) as {
    exercises: unknown[];
  };
  expect(exercises).toHaveLength(1);
  expect(exercises[0]).toMatchObject({
    title: 'Landmine Press',
    equipment: 'other',
    primary_muscle: 'shoulders',
    secondary_muscles: ['triceps'],
  });

  await add.click();
  await sheet.getByLabel('Name', { exact: true }).fill('Dropped');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await ask.getByRole('button', { name: 'Discard' }).click();
  await expect(sheet).toHaveCount(0);
});

test('editing sends what changed, and history fixes how it’s logged', async ({ page, request }) => {
  const account = await newAccount(request);
  const id = await addExercise(request, account, 'Paused Press', {
    secondary_muscles: ['triceps', 'abdominals'],
  });
  const fresh = await addExercise(request, account, 'Never Done');
  await addWorkout(request, account, 'Push Day', daysAgo(1), id, [{ weight_kg: 60, reps: 5 }]);
  await openAs(page, account, `/fitness/exercises/${id}`);
  await expect(page.getByTestId('record').first()).toBeVisible();

  // Changed on another device since: the form starts from that.
  await send(request, account, 'PATCH', `/exercises/${id}`, { title: 'Long Paused Press' });
  await pick(page, 'Edit');
  const sheet = page.getByRole('dialog', { name: 'Edit Exercise' });
  await expect(sheet.getByLabel('Name', { exact: true })).toHaveValue('Long Paused Press');
  await expect(sheet.getByLabel('How It’s Logged')).toHaveCount(0);
  await expect(sheet).toContainText('Weight and reps');
  await expect(sheet).toContainText('past sets would lose their numbers');
  await expect(sheet.getByRole('checkbox', { name: 'Triceps' })).toBeChecked();

  await sheet.getByLabel('Main Muscle').selectOption('triceps');
  const sent = page.waitForRequest((r) => r.method() === 'PATCH');
  await sheet.getByRole('button', { name: 'Save' }).click();
  expect((await sent).postDataJSON()).toEqual({
    primary_muscle: 'triceps',
    secondary_muscles: ['abdominals'],
  });
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('main')).toContainText('Triceps · Barbell');
  expect(await stored(request, account, id)).toMatchObject({
    title: 'Long Paused Press',
    type: 'weight_reps',
    secondary_muscles: ['abdominals'],
  });

  await page.goto(`/fitness/exercises/${fresh}`);
  await pick(page, 'Edit');
  await sheet.getByLabel('How It’s Logged').selectOption('duration');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toHaveCount(0);
  expect(await stored(request, account, fresh)).toMatchObject({ type: 'duration' });
});

test('Archive asks first; an archived exercise opens, is named in History, and is restored', async ({
  page,
  request,
}) => {
  const account = await newAccount(request);
  const id = await addExercise(request, account, 'Paused Press');
  const workout = await addWorkout(request, account, 'Push Day', daysAgo(1), id, [
    { weight_kg: 60, reps: 5 },
  ]);
  await openAs(page, account, `/fitness/exercises/${id}`);
  await pick(page, 'Archive');
  const ask = page.getByRole('alertdialog', { name: 'Archive “Paused Press”?' });
  await expect(ask).toContainText('Its history stays');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  expect(await stored(request, account, id)).toMatchObject({ archived: false });
  await pick(page, 'Archive');
  await ask.getByRole('button', { name: 'Archive' }).click();
  const restore = page.getByRole('button', { name: 'Restore Exercise' });
  await expect(restore).toBeVisible();
  expect(await stored(request, account, id)).toMatchObject({ archived: true });

  await page.goto(`/fitness/workouts/${workout}`);
  await page.getByRole('main').getByRole('link', { name: 'Paused Press' }).click();
  await expect(restore).toBeVisible();
  await expect(page.getByTestId('history-session')).toHaveCount(1);
  await restore.click();
  await expect(restore).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Paused Press', exact: true })).toBeFocused();
  expect(await stored(request, account, id)).toMatchObject({ archived: false });

  // One from the catalog can be archived, but not edited.
  await page.goto(`/fitness/exercises/${BENCH}`);
  await page.getByRole('button', { name: 'Exercise options' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Archive']);
});

test('the pinned note is edited in place', async ({ page, request }) => {
  const account = await newAccount(request);
  await openAs(page, account, `/fitness/exercises/${BENCH}`);
  const note = page.getByRole('button', { name: 'Add a Note' });
  const field = page.getByRole('textbox', { name: 'Pinned note' });
  await note.click();
  await expect(field).toBeFocused();
  await field.fill('Seat at 4\nPause at the chest');

  await page.route(`**/fitness/v1/exercises/${BENCH}`, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill(refuse('Not now')) : r.continue(),
  );
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toHaveText('Not now');
  await expect(field).toHaveValue('Seat at 4\nPause at the chest');
  await page.unroute(`**/fitness/v1/exercises/${BENCH}`);
  await page.getByRole('button', { name: 'Save' }).click();
  const shown = page.getByTestId('pinned-note');
  await expect(shown).toContainText('Seat at 4');
  await expect(shown).toBeFocused();
  expect(await stored(request, account, BENCH)).toMatchObject({
    pinned_note: 'Seat at 4\nPause at the chest',
  });

  // Leaving with something typed asks; Cancel puts it back.
  await shown.click();
  await field.fill('Lost');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'History' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(field).toHaveValue('Lost');
  await page.getByRole('main').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  await expect(shown).toContainText('Seat at 4');

  await shown.click();
  await field.fill(' ');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(note).toBeVisible();
  expect(await stored(request, account, BENCH)).toMatchObject({ pinned_note: null });
});

test('records, best weights, the chart, strength level and history, in pounds', async ({ page, request }) => {
  const account = await newAccount(request);
  await send(request, account, 'PATCH', '/settings', { unit_weight: 'lb' });
  for (let i = 0; i < 11; i++) {
    await addWorkout(request, account, `Push ${i}`, daysAgo(i), BENCH, [
      { type: 'warmup', weight_kg: 20, reps: 10 },
      { weight_kg: 100 - i, reps: 5, rpe: 8 },
    ]);
  }
  await addWorkout(request, account, 'Long ago', daysAgo(200), BENCH, [{ weight_kg: 60, reps: 8 }]);
  await openAs(page, account, `/fitness/exercises/${BENCH}`);

  await expect(page.getByRole('main')).toContainText('Chest · Barbell · 12 sessions');
  const heaviest = page.getByTestId('record').filter({ hasText: 'Heaviest weight' });
  await expect(heaviest).toContainText('220.46 lb');
  await expect(heaviest).toHaveAttribute('href', /\/fitness\/workouts\/[0-9a-f-]{36}$/);
  const best = section(page, 'Set Records');
  await expect(best.getByRole('link')).toHaveCount(2);
  await expect(best.getByRole('link').filter({ hasText: '5 reps' })).toContainText('220.46 lb');
  await expect(best.getByRole('link').filter({ hasText: '8 reps' })).toContainText('132.28 lb');

  const chart = section(page, 'Chart');
  await expect(chart.getByRole('img')).toHaveAccessibleName(/^Best 1RM \(estimated\): 12 points/);
  await chart.getByLabel('Range').selectOption('3m');
  await expect(chart.getByRole('img')).toHaveAccessibleName(/: 11 points/);
  await chart.getByLabel('Range').selectOption('all');
  await chart.getByLabel('Measure').selectOption('total_reps');
  await expect(chart.getByRole('img')).toHaveAccessibleName(
    /^Total reps: 12 points .*\(8 reps\).*\(5 reps\)/,
  );

  const strength = section(page, 'Strength Level');
  await expect(strength).toContainText('× body weight');
  await expect(strength).toContainText('Next: ');
  await expect(strength).toContainText('Elite');

  const sessions = page.getByTestId('history-session');
  await expect(sessions).toHaveCount(10);
  await expect(sessions.first()).toContainText('220.46 lb × 5');
  await expect(sessions.first()).toContainText('RPE 8');
  await expect(sessions.first()).toContainText('Heaviest weight');
  await page.getByRole('button', { name: 'Older Sessions' }).click();
  await expect(sessions).toHaveCount(12);
  await expect(page.getByRole('button', { name: 'Older Sessions' })).toHaveCount(0);
  await expect(section(page, 'How To').getByRole('listitem').first()).toBeVisible();
  await expect(section(page, 'About')).toContainText('Secondary Muscles');
  await sessions.first().getByRole('link', { name: 'Push 0' }).click();
  await expect(page).toHaveURL(/\/fitness\/workouts\/[0-9a-f-]{36}$/);
});

test('an exercise by time: only the measures it has', async ({ page, request }) => {
  const account = await newAccount(request);
  const id = await addExercise(request, account, 'Dead Hang', { type: 'duration' });
  await addWorkout(request, account, 'Grip', daysAgo(1), id, [{ duration_s: 90 }]);
  await openAs(page, account, `/fitness/exercises/${id}`);
  const chart = section(page, 'Chart');
  await expect(chart.getByRole('img')).toHaveAccessibleName(/^Best time: 1 points? .*1:30/);
  await expect(chart.getByLabel('Measure').getByRole('option')).toHaveText(['Best time']);
  await expect(section(page, 'Strength Level')).toHaveCount(0);
});

test('never done: what’s missing is said, not hidden', async ({ page, request }) => {
  const account = await newAccount(request);
  await openAs(page, account, `/fitness/exercises/${BENCH}`);
  await expect(page.getByRole('heading', { name: BENCH_TITLE })).toBeVisible();
  await expect(page.getByText(/^No records yet/)).toBeVisible();
  await expect(section(page, 'Chart')).toHaveCount(0);
  await expect(section(page, 'Strength Level')).toContainText('Log a set of 1 to 12 reps');
  await expect(page.getByText('Not done yet.')).toBeVisible();

  // Done, but without a sex or a weigh-in to compare with.
  await page.route('**/strength-level', (r) =>
    r.fulfill({
      json: {
        exercise_id: BENCH,
        lift: 'bench',
        best: { e1rm_kg: 100, workout_id: randomUUID(), local_date: daysAgo(1) },
        body_weight_kg: null,
        sex: null,
        age: null,
        ratio: null,
        level: null,
        thresholds: [],
        next: null,
      },
    }),
  );
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(section(page, 'Strength Level')).toContainText('your sex and a weigh-in');
});

test('what fails says so; an exercise that isn’t there leads back', async ({ page, request }) => {
  const account = await newAccount(request);
  await page.route('**/records', (r) => r.fulfill(refuse('Records are out')));
  await openAs(page, account, `/fitness/exercises/${BENCH}`);
  await expect(page.getByRole('alert')).toHaveText('Records are out');
  await expect(page.getByText(/^No records yet/)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: BENCH_TITLE })).toBeVisible();

  await page.setViewportSize(PHONE);
  await page.waitForLoadState('networkidle');
  await page.goto(`/fitness/exercises/${randomUUID()}`);
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Exercises' }).click();
  await expect(rows(page).first()).toBeVisible();
});

test('pressing Escape again and again never drops what was typed', async ({ page, request }) => {
  await openAs(page, await newAccount(request), '/fitness/exercises');
  await page.getByRole('button', { name: 'New Exercise' }).click();
  const sheet = page.getByRole('dialog', { name: 'New Exercise' });
  const question = page.getByRole('alertdialog');
  await sheet.getByLabel('Name').fill('Sled Push');
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape');
    await expect(question).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(sheet).toBeVisible();
  }
  await expect(sheet.getByLabel('Name')).toHaveValue('Sled Push');
});

test('a note being typed survives a narrower window, and Sign Out asks about it', async ({
  page,
  request,
}) => {
  await page.setViewportSize(WIDE);
  await openAs(page, await newAccount(request), `/fitness/exercises/${BENCH}`);
  await page.getByRole('button', { name: 'Add a Note' }).click();
  const field = page.getByRole('textbox', { name: 'Pinned note' });
  await field.fill('Seat at 4');
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(h1(page)).toHaveText(BENCH_TITLE);
  await expect(field).toHaveValue('Seat at 4');

  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign Out' }).click();
  const question = page.getByRole('alertdialog', { name: 'Discard Changes?' });
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(field).toHaveValue('Seat at 4');
});
