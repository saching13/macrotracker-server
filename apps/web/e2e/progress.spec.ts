import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { type Account, daysAgo, newAccount, signInAs } from './account';

/** Progress and the two pages under it with statistics: Muscles and Statistics. */
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });
const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

async function send(
  request: APIRequestContext,
  { headers }: Account,
  method: 'POST' | 'PUT' | 'PATCH',
  path: string,
  data: unknown,
) {
  const res = await request.fetch(`/fitness/v1${path}`, { method, headers, data });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
}

/** Your own exercise, so the muscles it trains don't depend on the catalog. */
async function addExercise(
  request: APIRequestContext,
  account: Account,
  title: string,
  primary: string,
  secondary: string[] = [],
) {
  const id = randomUUID();
  await send(request, account, 'POST', '/exercises', {
    id,
    title,
    type: 'weight_reps',
    equipment: 'barbell',
    primary_muscle: primary,
    secondary_muscles: secondary,
  });
  return id;
}

/** A 45-minute workout of one exercise: `sets` of 10 reps at `kg`. */
async function addWorkout(
  request: APIRequestContext,
  account: Account,
  exercise: string,
  date: string,
  { kg = 60, sets = 1, reps = 10 } = {},
) {
  const id = randomUUID();
  const start = new Date(`${date}T07:00:00`);
  await send(request, account, 'POST', '/workouts', {
    id,
    title: 'Session',
    local_date: date,
    started_at: start.toISOString(),
    ended_at: new Date(start.getTime() + 45 * 60_000).toISOString(),
    exercises: [
      {
        exercise_id: exercise,
        sets: Array.from({ length: sets }, () => ({ type: 'normal', weight_kg: kg, reps })),
      },
    ],
  });
  return id;
}

/** Signs in, then opens the page once nothing is being fetched. */
async function openAs(page: Page, account: Account, path: string) {
  await signInAs(page, account.email);
  await page.waitForLoadState('networkidle');
  await page.goto(path);
}

const noSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

test('Progress: the chart, the last 7 days, all time and records', async ({ page, request }) => {
  const account = await newAccount(request);
  const press = await addExercise(request, account, 'Test Press', 'chest');
  await addWorkout(request, account, press, daysAgo(21), { kg: 50 });
  const best = await addWorkout(request, account, press, daysAgo(0));
  await openAs(page, account, '/fitness/progress');
  await expect(h1(page)).toHaveText('Progress');

  await expect(page.getByRole('heading', { name: '0.8 hours this week' })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Duration per week, last 12 weeks/ })).toBeVisible();
  await expect(page.locator('.bar-chart .bar')).toHaveCount(12);
  await page.getByRole('button', { name: 'Volume', exact: true }).click();
  await expect(page.getByRole('heading', { name: '600 kg this week' })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Volume per week.*600 kg this week/ })).toBeVisible();
  await page.getByRole('button', { name: 'Reps', exact: true }).click();
  await expect(page.getByRole('heading', { name: '10 reps this week' })).toBeVisible();

  const week = region(page, 'Last 7 Days');
  await expect(week.getByRole('listitem')).toHaveCount(7);
  await expect(week.getByRole('listitem').last()).toContainText('Today: 1 workout');
  await expect(week).toContainText(/Streak\s*1 week$/);

  const all = page.getByTestId('profile-header');
  await expect(all).toContainText(/Total Workouts\s*2/);
  await expect(page.getByTestId('lifetime')).toContainText('1,100 kg');

  const record = page.getByTestId('recent-pr').filter({ hasText: 'Heaviest weight' });
  await expect(record).toContainText('Test Press');
  await expect(record).toContainText('60 kg');
  await record.click();
  await expect(page).toHaveURL(new RegExp(`/fitness/workouts/${best}$`));
});

test('Progress leads to the pages under it, and back', async ({ page, request }) => {
  const account = await newAccount(request);
  await openAs(page, account, '/fitness/progress');
  const row = (name: string) => page.getByRole('main').getByRole('link', { name, exact: true });
  await expect(row('Measurements')).toHaveAttribute('href', '/fitness/measures');
  await expect(row('Reports')).toHaveAttribute('href', '/fitness/reports');
  for (const name of ['Muscles', 'Statistics']) {
    await row(name).click();
    await expect(h1(page)).toHaveText(name);
    await page.getByRole('main').getByRole('link', { name: 'Progress' }).click();
    await expect(h1(page)).toHaveText('Progress');
  }

  await send(request, account, 'PATCH', '/settings', { modules: { body: false } });
  await page.reload();
  await expect(row('Reports')).toBeVisible();
  await expect(row('Measurements')).toHaveCount(0);
});

test('a new account: every page says there is nothing yet', async ({ page, request }) => {
  await openAs(page, await newAccount(request), '/fitness/progress');
  await expect(page.getByText('No workouts in the last 12 weeks.')).toBeVisible();
  await expect(page.getByText('No records in the last 4 weeks.')).toBeVisible();
  await expect(region(page, 'Last 7 Days')).toContainText('0 weeks');
  await expect(page.getByTestId('lifetime')).toContainText('0 kg');

  await page.goto('/fitness/muscles');
  await expect(page.getByText('No sets in the last 7 days.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Front: nothing.' })).toBeVisible();
  await expect(region(page, 'All Muscles')).toHaveCount(0);
  await expect(page.getByText('No sets in the last 12 weeks.')).toBeVisible();
  await expect(region(page, 'Recovery')).toContainText('Every muscle is fresh.');
  await page.getByLabel('Range').selectOption({ label: 'All Time' });
  await expect(page.getByText('No sets yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Frequency' }).click();
  await expect(page.getByText('No workouts yet.')).toBeVisible();

  await page.goto('/fitness/statistics');
  await expect(region(page, 'Trend')).toContainText('No workouts in the last 12 weeks.');
  await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: 'All' }).click();
  await expect(region(page, 'Sets per Muscle')).toContainText('No working sets in this range.');
  await expect(region(page, 'Muscle Distribution')).toContainText('Nothing trained in this range.');
  await expect(region(page, 'Main Exercises')).toContainText('No exercises in this range.');
  await expect(region(page, 'Lifetime')).toContainText(/Workouts\s*0/);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Muscles: the figures and the list, by volume, frequency and recovery', async ({ page, request }) => {
  const account = await newAccount(request);
  const press = await addExercise(request, account, 'Test Press', 'chest', ['triceps']);
  const run = await addExercise(request, account, 'Sled', 'cardio');
  await addWorkout(request, account, press, daysAgo(1), { sets: 3 });
  await addWorkout(request, account, run, daysAgo(2));
  await addWorkout(request, account, press, daysAgo(20), { sets: 4 });
  await addWorkout(request, account, press, daysAgo(20), { sets: 1 });
  await openAs(page, account, '/fitness/muscles');

  const front = page.getByRole('img', { name: /^Front: / });
  const back = page.getByRole('img', { name: /^Back: / });
  const list = region(page, 'All Muscles');
  const row = (name: string) => list.locator('.list-row').filter({ hasText: name });
  await expect(front).toHaveAccessibleName('Front: Chest 3 sets.');
  await expect(back).toHaveAccessibleName('Back: Triceps 1.5 sets.');
  await expect(list.locator('.list-row').first()).toContainText(/Chest.*1,800 kg.*3 sets/);
  await expect(row('Cardio')).toContainText('Not on the figure');
  await expect(row('Calves')).toContainText('0 sets');

  await page.getByLabel('Range').selectOption({ label: 'Last 30 Days' });
  await expect(front).toHaveAccessibleName('Front: Chest 8 sets.');
  await page.getByRole('button', { name: 'Frequency' }).click();
  // Trained on 2 of 30 days, though one had two workouts.
  await expect(front).toHaveAccessibleName('Front: Chest 0.5 days a week.');
  await page.getByLabel('Range').selectOption({ label: 'Last 7 Days' });
  await expect(front).toHaveAccessibleName('Front: Chest 1 day.');

  await page.getByRole('button', { name: 'Recovery' }).click();
  await expect(front).toHaveAccessibleName(/^Front: Chest (Fatigued|Recovering|Fresh), \d+%\.$/);
  await expect(page.getByLabel('Range')).toHaveCount(0);
  await expect(row('Calves')).toContainText('Fresh, 100%');

  await expect(region(page, 'Sets per Muscle by Week')).toContainText(/Chest.*0\.7 sets a week/);
  await expect(region(page, 'Recovery')).toContainText(/Chest.*%.*hours ago/);
});

test('Muscles: This Week begins on the schedule’s first day', async ({ page, request }) => {
  const account = await newAccount(request);
  const press = await addExercise(request, account, 'Test Press', 'chest');
  await addWorkout(request, account, press, daysAgo(0));
  for (const [week_start, first] of [
    ['sun', 0],
    ['mon', 1],
  ] as const) {
    await send(request, account, 'PUT', '/schedule', { mode: 'weekly', week_start, slots: [] });
    if (week_start === 'sun') await openAs(page, account, '/fitness/muscles');
    else await page.reload();
    const asked = page.waitForRequest((r) => {
      const u = new URL(r.url());
      if (!u.pathname.endsWith('/stats/muscles/distribution')) return false;
      const from = u.searchParams.get('from')!;
      const days = (Date.parse(daysAgo(0)) - Date.parse(from)) / 86_400_000;
      return new Date(from).getUTCDay() === first && days < 7;
    });
    await page.getByLabel('Range').selectOption({ label: 'This Week' });
    await asked;
    await expect(page.getByRole('img', { name: /^Front: / })).toHaveAccessibleName('Front: Chest 1 set.');
  }
});

test('Muscles and Statistics: all time, however long ago it began', async ({ page, request }) => {
  const account = await newAccount(request);
  const press = await addExercise(request, account, 'Test Press', 'chest');
  await addWorkout(request, account, press, daysAgo(1), { sets: 2 });
  await addWorkout(request, account, press, daysAgo(800), { sets: 5 });
  await openAs(page, account, '/fitness/muscles');
  const front = page.getByRole('img', { name: /^Front: / });
  await page.getByLabel('Range').selectOption({ label: 'Last Year' });
  await expect(front).toHaveAccessibleName('Front: Chest 2 sets.');
  await page.getByLabel('Range').selectOption({ label: 'All Time' });
  await expect(front).toHaveAccessibleName('Front: Chest 7 sets.');

  // A typo in the year: more than the server compares, and a bar for every year since.
  await addWorkout(request, account, press, '1901-05-05', { sets: 9 });
  await page.reload();
  await page.getByLabel('Range').selectOption({ label: 'All Time' });
  await expect(front).toHaveAccessibleName('Front: Chest 7 sets.');
  await page.goto('/fitness/statistics');
  await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: 'All' }).click();
  await expect(region(page, 'Sets per Muscle')).toContainText('7 sets');
  await page.getByRole('button', { name: 'By Year' }).click();
  await expect(page.getByRole('img', { name: /^Volume per year/ })).toBeVisible();
  await noSidewaysScroll(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Statistics: the trend, muscles, exercises and totals', async ({ page, request }) => {
  const account = await newAccount(request);
  const muscles = ['chest', 'lats', 'quadriceps', 'hamstrings', 'calves', 'biceps', 'triceps'];
  const ids: string[] = [];
  for (const [i, muscle] of muscles.entries()) {
    ids.push(await addExercise(request, account, `Move for ${muscle}`, muscle));
    await addWorkout(request, account, ids[i]!, daysAgo(i), { sets: 8 - i });
  }
  await addWorkout(request, account, ids[0]!, daysAgo(40), { sets: 2 });
  await openAs(page, account, '/fitness/statistics');

  const trend = region(page, 'Trend');
  await expect(trend.getByRole('img', { name: /^Volume per week, last 12 weeks/ })).toBeVisible();
  await trend.getByLabel('Measure').selectOption({ label: 'Workouts' });
  await expect(trend.getByRole('img', { name: /^Workouts per week.* 8 in all/ })).toBeVisible();
  await trend.getByRole('button', { name: 'By Month' }).click();
  await expect(trend.getByRole('img', { name: /^Workouts per month, last 12 months/ })).toBeVisible();
  await expect(trend.locator('.bar')).toHaveCount(12);
  await trend.getByRole('button', { name: 'By Year' }).click();
  await expect(trend.getByRole('img', { name: /^Workouts per year/ })).toBeVisible();
  await expect(trend.getByLabel('Measure').locator('option')).toHaveCount(5);

  const sets = region(page, 'Sets per Muscle');
  await expect(sets.locator('.hbar')).toHaveCount(6);
  await expect(sets.locator('.hbar').first()).toContainText(/Chest.*8 sets/);
  await sets.getByRole('button', { name: 'Show All' }).click();
  await expect(sets.locator('.hbar')).toHaveCount(7);
  await sets.getByRole('button', { name: 'Show Less' }).click();
  await expect(sets.locator('.hbar')).toHaveCount(6);

  // 8 of 35 sets now; all of them were chest in the 30 days before.
  const shares = region(page, 'Muscle Distribution');
  await expect(shares.locator('.hbar').first()).toContainText(/Chest.*23% \(was 100%\)/);
  await shares.getByRole('button', { name: 'Workouts' }).click();
  await expect(shares.locator('.hbar').first()).toContainText(/Chest.*14% \(was 100%\)/);
  await shares.getByRole('button', { name: 'Volume' }).click();
  await shares.getByRole('button', { name: 'Duration' }).click();
  await expect(shares.locator('.hbar')).toHaveCount(7);

  await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: '3 Months' }).click();
  await expect(sets.locator('.hbar').first()).toContainText(/Chest.*10 sets/);
  await expect(shares).not.toContainText('was');

  await expect(region(page, 'Last 7 Days')).toContainText(/Workouts\s*7.*Sets\s*35/);
  await expect(region(page, 'Lifetime')).toContainText(/Workouts\s*8.*Reps\s*370/);
  const eating = region(page, 'Eating on Training Days');
  await expect(eating).toContainText(/Training Days|No fully logged diary days/);

  const main = region(page, 'Main Exercises').getByRole('link', { name: /Move for chest/ });
  await expect(main).toContainText('2 sessions · 10 sets · best 1RM 80 kg');
  await main.click();
  await expect(page).toHaveURL(new RegExp(`/fitness/exercises/${ids[0]}$`));
});

test('pounds in the millions and long names fit a small screen with large text', async ({
  page,
  request,
}) => {
  const account = await newAccount(request);
  await send(request, account, 'PATCH', '/settings', { unit_weight: 'lb' });
  const press = await addExercise(
    request,
    account,
    'Single-Arm Chest-Supported Dumbbell Row with an Extraordinarily Long Name',
    'upper_back',
    ['lower_back', 'forearms'],
  );
  await addWorkout(request, account, press, daysAgo(3), { kg: 900, reps: 1000 });
  await addWorkout(request, account, press, daysAgo(1), { kg: 1000, reps: 1000, sets: 4 });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.style.fontSize = '200%';
    });
  });
  await openAs(page, account, '/fitness/progress');
  await expect(page.getByTestId('lifetime')).toContainText('10,802,638 lb');
  await expect(page.getByTestId('recent-pr').first()).toBeVisible();
  await page.getByRole('button', { name: 'Volume', exact: true }).click();
  await expect(page.locator('.bar-chart')).toBeVisible();
  await noSidewaysScroll(page);
  await page.goto('/fitness/muscles');
  await expect(region(page, 'All Muscles')).toContainText('lb');
  await expect(region(page, 'Sets per Muscle by Week')).toContainText('Upper back');
  await noSidewaysScroll(page);
  await page.goto('/fitness/statistics');
  await expect(region(page, 'Main Exercises').getByRole('link')).toBeVisible();
  await expect(region(page, 'Lifetime')).toContainText('10,802,638 lb');
  await noSidewaysScroll(page);
});

test('a part that fails to load says so, and the rest stays', async ({ page, request }) => {
  const account = await newAccount(request);
  const press = await addExercise(request, account, 'Test Press', 'chest');
  await addWorkout(request, account, press, daysAgo(1));
  await page.route(
    (u) => u.pathname === '/fitness/v1/stats/muscles/distribution',
    (r) => r.fulfill({ status: 400, json: { error: { code: 'x', message: 'Not now', request_id: 'x' } } }),
  );
  await openAs(page, account, '/fitness/statistics');
  await expect(page.getByRole('alert')).toHaveText('Not now');
  await expect(region(page, 'Main Exercises')).toContainText('Test Press');
  await expect(region(page, 'Lifetime')).toContainText(/Workouts\s*1/);
});
