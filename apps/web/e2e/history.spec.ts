import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { type Account, daysAgo, newAccount, signInAs } from './account';

/** History: workouts by week, the workout beside the list on a wide window, and the calendar. */
const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';

const cards = (page: Page) => page.getByTestId('workout-card');
const pane = (page: Page) => page.getByRole('region', { name: 'Workout', exact: true });
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });

/** "Mon, Dec 21", as the pages write a day. */
const dayName = (date: string) =>
  new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));

async function send(
  request: APIRequestContext,
  { headers }: Account,
  method: 'POST' | 'PATCH' | 'PUT',
  path: string,
  data: unknown,
) {
  const res = await request.fetch(path, { method, headers, data });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
}

/** A 45-minute workout with one exercise, unless told otherwise. */
async function addWorkout(
  request: APIRequestContext,
  account: Account,
  { title, date, ...rest }: { title: string; date: string } & Record<string, unknown>,
) {
  const id = randomUUID();
  const start = new Date(`${date}T07:00:00`);
  await send(request, account, 'POST', '/fitness/v1/workouts', {
    id,
    title,
    local_date: date,
    started_at: start.toISOString(),
    ended_at: new Date(start.getTime() + 45 * 60_000).toISOString(),
    exercises: [{ exercise_id: BENCH, sets: [{ type: 'normal', weight_kg: 60, reps: 10 }] }],
    ...rest,
  });
  return id;
}

/** Signs in, then opens the page once nothing is being fetched. */
async function openAs(page: Page, account: Account, path: string) {
  await signInAs(page, account.email);
  await page.waitForLoadState('networkidle');
  await page.goto(path);
}

/** The single workouts asked for, and any answer that one doesn't exist. */
function watchWorkouts(page: Page) {
  const asked: string[] = [];
  const missing: string[] = [];
  page.on('response', (r) => {
    const id = /\/fitness\/v1\/workouts\/([^/?]+)$/.exec(r.url())?.[1];
    if (!id || r.request().method() !== 'GET') return;
    asked.push(id);
    if (r.status() === 404) missing.push(id);
  });
  return { asked, missing };
}

test('workouts by week, with older ones on request', async ({ page, request }) => {
  const account = await newAccount(request);
  for (let i = 0; i < 34; i++) {
    await addWorkout(request, account, { title: `Session ${i}`, date: daysAgo(i) });
  }
  await openAs(page, account, '/fitness/workouts');
  await expect(h1(page)).toHaveText('History');
  await expect(page.getByRole('heading', { name: 'This Week' })).toBeVisible();
  await expect(cards(page)).toHaveCount(30);
  const newest = cards(page).first();
  await expect(newest).toContainText('Session 0');
  await expect(newest).toContainText(`${dayName(daysAgo(0))} · 45m · 600 kg`);
  await expect(newest).toContainText('1 exercise · 1 set');
  await expect(page.getByTestId('week').first()).toContainText(/\d workouts? · [\d,]+ kg/);

  await page.getByRole('button', { name: 'Older Workouts' }).click();
  await expect(cards(page)).toHaveCount(34);
  await expect(page.getByRole('button', { name: 'Older Workouts' })).toHaveCount(0);
  // The week cut by the end of the first page is still one section.
  const names = await page.getByTestId('week').getByRole('heading').allTextContents();
  expect(new Set(names).size).toBe(names.length);
  expect(names[1]).toBe('Last Week');
});

test('no workouts yet: a way to import them', async ({ page, request }) => {
  await openAs(page, await newAccount(request), '/fitness/workouts');
  await expect(page.getByText('No workouts yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Log a Workout' })).toHaveAttribute(
    'href',
    '/fitness/workouts/new',
  );
  await page.getByRole('link', { name: 'Import Workouts' }).click();
  await expect(page).toHaveURL(/\/fitness\/import$/);
});

test('a failed load is said, and the list stays', async ({ page, request }) => {
  const account = await newAccount(request);
  for (let i = 0; i < 31; i++) await addWorkout(request, account, { title: `S${i}`, date: daysAgo(i) });
  await page.route(
    (u) => u.pathname === '/fitness/v1/workouts' && u.searchParams.has('cursor'),
    (r) => r.fulfill({ status: 400, json: { error: { code: 'x', message: 'Not now', request_id: 'x' } } }),
  );
  await openAs(page, account, '/fitness/workouts');
  await page.getByRole('button', { name: 'Older Workouts' }).click();
  await expect(page.getByRole('alert')).toHaveText('Not now');
  await expect(cards(page)).toHaveCount(30);
});

test('a workout shows everything that was logged', async ({ page, request }) => {
  const account = await newAccount(request);
  const [press, planned, gym] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [id, title] of [
    [press, 'Test Press'],
    [planned, 'Planned Press'],
  ]) {
    await send(request, account, 'POST', '/fitness/v1/exercises', {
      id,
      title,
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'chest',
    });
  }
  await send(request, account, 'POST', '/fitness/v1/gyms', {
    id: gym,
    name: 'Garage',
    unit: 'kg',
    bars: [{ name: 'Bar', weight: 20 }],
    plates: [
      { weight: 20, unit: 'kg', count: 4 },
      { weight: 5, unit: 'kg', count: 2 },
    ],
    active: false,
  });
  await addWorkout(request, account, {
    title: 'Before',
    date: daysAgo(9),
    exercises: [{ exercise_id: press, sets: [{ type: 'normal', weight_kg: 40, reps: 5 }] }],
  });
  const id = await addWorkout(request, account, {
    title: 'Push Day',
    date: daysAgo(1),
    gym_id: gym,
    notes: 'Slept badly',
    exercises: [
      {
        exercise_id: press,
        substituted_for: planned,
        superset_group: 3,
        notes: 'Elbows in',
        sets: [
          { type: 'warmup', weight_kg: 40, reps: 5 },
          { type: 'normal', weight_kg: 70, reps: 5, rpe: 8, rir: 2 },
        ],
      },
      // Logged twice: its session record is said once.
      { exercise_id: press, superset_group: 3, sets: [{ type: 'dropset', weight_kg: 50, reps: 10 }] },
    ],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openAs(page, account, `/fitness/workouts/${id}`);
  await expect(h1(page)).toHaveText('Push Day');
  const main = page.getByRole('main');
  await expect(main).toContainText(`${dayName(daysAgo(1))}, ${daysAgo(1).slice(0, 4)} · 7:00`);
  await expect(main).toContainText('7:45');
  await expect(main).toContainText('Slept badly');
  await expect(page.getByTestId('workout-pr').first()).toContainText('Test Press');
  await expect(page.getByTestId('workout-pr').filter({ hasText: 'Heaviest weight' })).toContainText('70 kg');

  const exercises = page.getByTestId('workout-exercise');
  await expect(exercises).toHaveCount(2);
  await expect(exercises.first()).toContainText('Superset 1');
  await expect(exercises.nth(1)).toContainText('Superset 1');
  await expect(exercises.first()).toContainText('Instead of Planned Press');
  await expect(exercises.first()).toContainText('Elbows in');
  await expect(page.getByTestId('session-pr')).toHaveCount(1);
  const sets = page.getByTestId('set-row');
  await expect(sets).toHaveCount(3);
  await expect(sets.nth(0)).toContainText('W');
  await expect(sets.nth(1)).toContainText('70 kg × 5 · RPE 8 · 2 RIR');
  await expect(sets.nth(1)).toContainText('Heaviest weight');
  await expect(sets.nth(1).getByTestId('set-plates')).toContainText('20 + 2×(20, 5) kg');
  await expect(sets.nth(2)).toContainText('D');

  await expect(page.getByRole('link', { name: 'Edit' })).toHaveAttribute(
    'href',
    `/fitness/workouts/${id}/edit`,
  );
  await expect(exercises.first().getByRole('link', { name: 'Test Press' })).toHaveAttribute(
    'href',
    `/fitness/exercises/${press}`,
  );
  await main.getByRole('link', { name: 'History' }).click();
  await expect(h1(page)).toHaveText('History');
  await expect(cards(page).first()).toContainText(/\d records/);
});

test('from 1,200 px the workout is beside the list', async ({ page, request }) => {
  const account = await newAccount(request);
  const older = await addWorkout(request, account, { title: 'Older one', date: daysAgo(3) });
  const newer = await addWorkout(request, account, { title: 'Newer one', date: daysAgo(1) });
  const { asked } = watchWorkouts(page);
  await page.setViewportSize({ width: 1199, height: 800 });
  await openAs(page, account, '/fitness/workouts');
  await expect(cards(page)).toHaveCount(2);
  await page.waitForLoadState('networkidle');
  await expect(pane(page)).toHaveCount(0);
  expect(asked).toEqual([]);

  // The window grows: the newest workout appears.
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(pane(page).getByRole('heading', { level: 2, name: 'Newer one' })).toBeVisible();
  await expect(cards(page).first()).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/\/fitness\/workouts$/);

  await cards(page).nth(1).click();
  await expect(page).toHaveURL(new RegExp(`/fitness/workouts/${older}$`));
  await expect(pane(page).getByRole('heading', { level: 2, name: 'Older one' })).toBeVisible();
  await expect(cards(page).nth(1)).toHaveAttribute('aria-current', 'page');
  await expect(cards(page).first()).not.toHaveAttribute('aria-current', 'page');
  await expect(h1(page)).toHaveText('History');

  await page.goBack();
  await expect(pane(page).getByRole('heading', { level: 2, name: 'Newer one' })).toBeVisible();
  await cards(page).first().click();
  await expect(page).toHaveURL(new RegExp(`${newer}$`));

  // Narrower again: just the workout that was open.
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(h1(page)).toHaveText('Newer one');
  await expect(cards(page)).toHaveCount(0);
});

test('the list keeps its place, and a workout starts at its top', async ({ page, request }) => {
  const account = await newAccount(request);
  const exercises = Array.from({ length: 12 }, () => ({
    exercise_id: BENCH,
    sets: Array.from({ length: 4 }, () => ({ type: 'normal', weight_kg: 60, reps: 5 })),
  }));
  for (let i = 0; i < 20; i++) {
    await addWorkout(request, account, { title: `Long ${i}`, date: daysAgo(i), exercises });
  }
  await page.setViewportSize({ width: 1280, height: 700 });
  await openAs(page, account, '/fitness/workouts');
  await expect(pane(page).getByTestId('workout-exercise')).toHaveCount(12);
  await pane(page).evaluate((e) => e.scrollTo(0, 500));
  const row = cards(page).filter({ hasText: 'Long 15' });
  await row.scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  await row.click();
  const title = pane(page).getByRole('heading', { level: 2, name: 'Long 15' });
  await expect(title).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  expect(await pane(page).evaluate((e) => e.scrollTop)).toBe(0);

  // Also when it's come back to: the scroll of the one before it isn't its own.
  await pane(page).evaluate((e) => e.scrollTo(0, 500));
  await cards(page).filter({ hasText: 'Long 14' }).click();
  await expect(pane(page).getByRole('heading', { level: 2, name: 'Long 14' })).toBeInViewport();
  await pane(page).getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(h1(page)).toHaveText('Edit Workout');
  await page.goBack();
  await expect(pane(page).getByRole('heading', { level: 2, name: 'Long 14' })).toBeInViewport();
});

test('a slow delete leaves alone what was opened meanwhile', async ({ page, request }) => {
  const account = await newAccount(request);
  for (const n of [2, 1, 0]) await addWorkout(request, account, { title: `Day ${n}`, date: daysAgo(n) });
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/fitness/v1/workouts/*', async (route) => {
    if (route.request().method() === 'DELETE') await held;
    await route.continue();
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openAs(page, account, '/fitness/workouts');
  await cards(page).filter({ hasText: 'Day 1' }).click();
  await expect(pane(page).getByRole('heading', { level: 2, name: 'Day 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Workout options' }).click();
  await page.getByRole('menuitem', { name: 'Delete Workout' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete Workout' }).click();
  await cards(page).filter({ hasText: 'Day 2' }).click();
  await expect(pane(page).getByRole('heading', { level: 2, name: 'Day 2' })).toBeVisible();
  const url = page.url();
  release();
  await expect(cards(page)).toHaveCount(2);
  await expect(pane(page).getByRole('heading', { level: 2, name: 'Day 2' })).toBeVisible();
  expect(page.url()).toBe(url);
});

test('a day’s workout that can’t be read isn’t loading forever', async ({ page, request }) => {
  const account = await newAccount(request);
  await addWorkout(request, account, { title: 'Gone', date: daysAgo(0) });
  await page.route(/\/fitness\/v1\/workouts\/[0-9a-f-]{36}$/, (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'not_found', message: 'No such workout', request_id: 'x' } },
    }),
  );
  await openAs(page, account, '/fitness/calendar');
  await page
    .locator('main table button[aria-current="date"], main table [aria-current="date"] button')
    .first()
    .click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('Loading…')).toHaveCount(0);
});

test('deleting a workout asks first and leaves no error', async ({ page, request }) => {
  const account = await newAccount(request);
  const ids: string[] = [];
  for (const n of [3, 2, 1, 0]) {
    ids.unshift(await addWorkout(request, account, { title: `Day ${n}`, date: daysAgo(n) }));
  }
  const { missing } = watchWorkouts(page);
  const remove = async (title: string) => {
    await page.getByRole('button', { name: 'Workout options' }).click();
    await page.getByRole('menuitem', { name: 'Delete Workout' }).click();
    const ask = page.getByRole('alertdialog', { name: `Delete “${title}”?` });
    await expect(ask).toContainText('This can’t be undone.');
    return ask;
  };
  await page.setViewportSize({ width: 1280, height: 800 });
  await openAs(page, account, '/fitness/workouts');
  const shown = (title: string) => pane(page).getByRole('heading', { level: 2, name: title });

  // The newest, shown without being chosen.
  await expect(shown('Day 0')).toBeVisible();
  await (await remove('Day 0')).getByRole('button', { name: 'Cancel' }).click();
  await expect(cards(page)).toHaveCount(4);
  await (await remove('Day 0')).getByRole('button', { name: 'Delete Workout' }).click();
  await expect(shown('Day 1')).toBeVisible();
  await expect(cards(page)).toHaveCount(3);
  await expect(h1(page)).toBeFocused();

  // One that was chosen.
  await cards(page).filter({ hasText: 'Day 2' }).click();
  await expect(shown('Day 2')).toBeVisible();
  await (await remove('Day 2')).getByRole('button', { name: 'Delete Workout' }).click();
  await expect(page).toHaveURL(/\/fitness\/workouts$/);
  await expect(shown('Day 1')).toBeVisible();
  await expect(cards(page)).toHaveCount(2);
  await expect(h1(page)).toBeFocused();

  // On its own page.
  await page.setViewportSize({ width: 390, height: 844 });
  await cards(page).filter({ hasText: 'Day 3' }).click();
  await expect(h1(page)).toHaveText('Day 3');
  await (await remove('Day 3')).getByRole('button', { name: 'Delete Workout' }).click();
  await expect(h1(page)).toHaveText('History');
  await expect(h1(page)).toBeFocused();
  await expect(cards(page)).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(missing).toEqual([]);

  // Its address, opened later, says so and leads back.
  await page.goto(`/fitness/workouts/${ids[3]}`);
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'History' }).click();
  await expect(cards(page)).toHaveCount(1);
});

test('the calendar: a month, a day’s workouts and the year', async ({ page, request }) => {
  const account = await newAccount(request);
  const today = daysAgo(0);
  await addWorkout(request, account, { title: 'Morning', date: today });
  const evening = await addWorkout(request, account, { title: 'Evening', date: today });
  const month = (n: number) => {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n);
    return d;
  };
  const monthName = (n: number) =>
    new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(month(n));
  const before = `${month(-1).toISOString().slice(0, 7)}-05`;
  await addWorkout(request, account, { title: 'Last month', date: before });

  await openAs(page, account, '/fitness/workouts');
  await page.getByRole('link', { name: 'Calendar' }).click();
  await expect(h1(page)).toHaveText('Calendar');
  await expect(page.getByRole('heading', { name: monthName(0) })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next Month' })).toBeDisabled();
  const day = page.getByRole('button', { name: `${dayName(today)}: 2 workouts` });
  await day.click();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  const rows = page.getByTestId('day-workout');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Evening' })).toContainText('45m · 600 kg');
  await expect(page.getByTestId('days-trained')).toHaveText('1 day');
  await expect(page.getByTestId('streak')).toHaveText(/^[1-9]\d* weeks?$/);
  await expect(page.getByText('2 training days in the last year')).toBeVisible();

  // The old month stays until the new one is there.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/fitness/v1/calendar*', async (r) => {
    await held;
    await r.continue();
  });
  await page.getByRole('button', { name: 'Previous Month' }).click();
  await expect(page.getByRole('heading', { name: monthName(0) })).toBeVisible();
  answer();
  await expect(page.getByRole('heading', { name: monthName(-1) })).toBeVisible();
  await expect(rows).toHaveCount(0);
  await page.getByRole('button', { name: `${dayName(before)}: 1 workout` }).click();
  await expect(rows).toContainText('Last month');
  await page.getByRole('button', { name: `${dayName(before.replace(/05$/, '06'))}: no workout` }).click();
  await expect(page.getByText('No workout this day.')).toBeVisible();

  await page.getByRole('button', { name: 'Next Month' }).click();
  await day.click();
  await rows.filter({ hasText: 'Evening' }).click();
  await expect(page).toHaveURL(new RegExp(`/fitness/workouts/${evening}$`));
});

test('the calendar’s weeks start on the account’s first day', async ({ page, request }) => {
  const account = await newAccount(request);
  await send(request, account, 'PUT', '/fitness/v1/schedule', {
    mode: 'weekly',
    week_start: 'sun',
    slots: [],
  });
  await openAs(page, account, '/fitness/calendar');
  await expect(page.getByRole('columnheader').first()).toContainText('Sunday');
  await expect(page.getByRole('columnheader')).toHaveCount(7);
  await page.getByRole('main').getByRole('link', { name: 'History' }).click();
  await expect(page).toHaveURL(/\/fitness\/workouts$/);
});
