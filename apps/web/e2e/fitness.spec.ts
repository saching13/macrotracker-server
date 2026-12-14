import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

/**
 * F6: the fitness pages. Log a workout after the fact and see its records in
 * the feed, build a routine and a schedule, import a Hevy CSV through the
 * preview → mappings → commit flow, and switch the units to pounds. Each
 * project (desktop, phone) uses its own exercise, so their records don't mix.
 */
const email = process.env.E2E_EMAIL ?? 'e2e@example.test';
const password = process.env.E2E_PASSWORD ?? 'e2e-password-1234';

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// One sign-in for the file (sign-in is rate limited): the tests share a page, in order.
test.describe.configure({ mode: 'serial' });
let page: Page;
let auth: Record<string, string>;

test.beforeAll(async ({ browser }, info) => {
  const { baseURL, viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = info.project.use;
  page = await browser.newPage({ baseURL, viewport, deviceScaleFactor, isMobile, hasTouch, userAgent });
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  // A bearer token for arranging data through the API, from the browser's own refresh cookie.
  const token = await page.evaluate(async () => {
    const csrf = decodeURIComponent(/(?:^|;\s*)mt_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '');
    const res = await fetch('/v1/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'x-csrf-token': csrf },
    });
    return ((await res.json()) as { access_token: string }).access_token;
  });
  auth = { authorization: `Bearer ${token}` };
});

test.afterAll(async () => {
  await page.close();
});

/** A deep link: the server serves the fitness pages, and the session survives the load. */
async function open(path: string) {
  // Not mid-refresh: a reload that cuts off a token refresh loses the rotated cookie.
  await page.waitForLoadState('networkidle');
  await page.goto(path);
}

const fitnessTab = (name: string) =>
  page.getByRole('navigation', { name: 'Fitness' }).getByRole('link', { name, exact: true }).click();

test('the Fitness tab opens the fitness home', async () => {
  await open('/');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Fitness' }).click();
  await expect(page.getByRole('heading', { name: 'Fitness', exact: true })).toBeVisible();
  await expect(page.getByTestId('profile-header')).toContainText('Workouts');
});

test('logs a past workout and sees its records in the feed', async ({ request }, info) => {
  const name = `E2E Press ${info.project.name}`;
  // A custom exercise and an earlier session to beat (a first session sets no records).
  const exerciseId = randomUUID();
  const ex = await request.post('/fitness/v1/exercises', {
    headers: auth,
    data: { id: exerciseId, title: name, type: 'weight_reps', equipment: 'barbell', primary_muscle: 'chest' },
  });
  expect(ex.ok(), await ex.text()).toBe(true);
  const start = new Date(`${daysAgo(4)}T18:00:00`);
  const base = await request.post('/fitness/v1/workouts', {
    headers: auth,
    data: {
      id: randomUUID(),
      title: `E2E baseline ${info.project.name}`,
      local_date: daysAgo(4),
      started_at: start.toISOString(),
      ended_at: new Date(start.getTime() + 3_600_000).toISOString(),
      exercises: [{ exercise_id: exerciseId, sets: [{ type: 'normal', weight_kg: 60, reps: 5 }] }],
    },
  });
  expect(base.ok(), await base.text()).toBe(true);

  await open('/fitness/workouts');
  await page.getByRole('link', { name: 'Add past workout' }).click();
  await expect(page.getByRole('heading', { name: 'Add past workout' })).toBeVisible();
  const title = `E2E backfill ${info.project.name}`;
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Date').fill(daysAgo(2));
  await page.getByRole('button', { name: 'Add exercise' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add exercise' });
  await sheet.getByPlaceholder('Search exercises').fill(name);
  await sheet.getByTestId('exercise-option').filter({ hasText: name }).click();
  await page.getByLabel('Set 1 weight (kg)').fill('70');
  await page.getByLabel('Set 1 reps').fill('5');
  await page.getByRole('button', { name: '+ Add set' }).click();
  await page.getByLabel('Set 2 reps').fill('6');
  await page.getByRole('button', { name: 'Save workout' }).click();

  // The detail shows the records it set.
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByTestId('workout-pr').first()).toBeVisible();
  await expect(page.getByTestId('set-row')).toHaveCount(2);
  await expect(page.getByTestId('set-row').first()).toContainText('70 kg × 5');

  // The feed: grouped by week, with the PR count.
  await page.getByRole('link', { name: '‹ Workouts' }).click();
  const card = page.getByTestId('workout-card').filter({ hasText: title });
  await expect(card).toBeVisible();
  await expect(card).toContainText('PR');

  // Edit it: one more rep on set 2.
  await card.click();
  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Set 2 reps').fill('7');
  await page.getByRole('button', { name: 'Save workout' }).click();
  await expect(page.getByTestId('set-row').nth(1)).toContainText('× 7');

  // The exercise's page has the record and the history.
  await page.getByRole('link', { name }).first().click();
  await expect(page.getByTestId('record').first()).toBeVisible();
  await expect(page.getByTestId('history-session')).toHaveCount(2);
});

test('creates a routine and puts it on the schedule', async () => {
  const info = test.info();
  await open('/fitness/routines');
  const name = `E2E Push ${info.project.name}`;
  await page.getByRole('link', { name: 'New routine' }).click();
  await page.getByLabel('Routine name').fill(name);
  await page.getByRole('button', { name: 'Add exercise' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add exercise' });
  await sheet.getByPlaceholder('Search exercises').fill('bench press barbell');
  await sheet.getByTestId('exercise-option').first().click();
  await expect(page.getByTestId('routine-exercise')).toHaveCount(1);
  await page.getByLabel('Set 1 reps from').fill('6');
  await page.getByLabel('Set 1 reps to').fill('10');
  await page.getByRole('button', { name: 'Save routine' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Routines' })).toBeVisible();
  const routine = page.getByTestId('routine').filter({ hasText: name });
  await expect(routine).toContainText('1 exercises · 3 sets');

  // Every weekday on this routine: the next session is it.
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
    await page.getByLabel(day, { exact: true }).selectOption({ label: name });
  }
  await page.getByRole('button', { name: 'Save schedule' }).click();
  await expect(page.getByText(`Next: ${name}`)).toBeVisible();
  await fitnessTab('Home');
  await expect(page.getByTestId('next-session')).toHaveText(name);

  // Reopen it: the rep range stuck.
  await fitnessTab('Routines');
  await page.getByTestId('routine').filter({ hasText: name }).click();
  await expect(page.getByLabel('Set 1 reps to')).toHaveValue('10');
});

test('imports a Hevy CSV through preview and commit', async () => {
  await open('/fitness/import');
  await page.getByLabel('From').selectOption('hevy-csv');
  await page.getByLabel('CSV file').setInputFiles('../../fixtures/fitness/import/hevy.csv');
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByTestId('import-status')).toContainText('Ready to review');
  await expect(page.getByTestId('import-counts')).toContainText('2 workouts');
  // The unreadable row is a warning, not a failure.
  await expect(page.getByText(/Warnings \(\d+\)/)).toBeVisible();

  // Map one exercise by hand.
  await page.getByTestId('import-exercise').filter({ hasText: 'Landmine Twist' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Keep as a new custom exercise' }).click();
  await expect(page.getByTestId('import-exercise').filter({ hasText: 'Landmine Twist' })).toContainText(
    'your mapping',
  );

  await page.getByRole('button', { name: 'Commit import' }).click();
  await expect(page.getByTestId('import-status')).toContainText('Imported', { timeout: 20_000 });
  await expect(page.getByTestId('import-result')).toContainText('Wrote 2 workouts');
  await page.getByRole('link', { name: 'See your workouts' }).click();
  await expect(page.getByTestId('workout-card').filter({ hasText: 'Push Day' })).toBeVisible();
});

test('switching to pounds shows lb everywhere', async () => {
  await open('/fitness/settings');
  await page.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'lb' }).click();
  await expect(
    page.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'lb' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Weight rounding step')).toHaveValue('5');
  await fitnessTab('Workouts');
  await expect(page.getByTestId('workout-card').first()).toContainText(' lb');
  await page.getByTestId('workout-card').first().click();
  await expect(page.getByTestId('set-row').first()).toContainText('lb');

  // Back to kilograms for the other tests.
  await page.getByRole('link', { name: '‹ Workouts' }).click();
  await fitnessTab('Settings');
  await page.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'kg' }).click();
  await expect(page.getByLabel('Weight rounding step')).toHaveValue('2.5');
});

test('adds a body measurement', async () => {
  await open('/fitness/measures');
  await page.getByRole('button', { name: 'Add measurement' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add measurement' });
  await sheet.getByLabel('Date').fill(daysAgo(1));
  await sheet.getByLabel('Waist (cm)').fill('81.5');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('measurement').first()).toContainText('Waist 81.5 cm');
});
