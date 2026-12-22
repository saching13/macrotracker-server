import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { type Account, daysAgo, newAccount, signInAs } from './account';

/** Reports: the list, a month's and a year's, and the ones before and after. */
const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });
const total = (page: Page, name: string) => page.getByTestId('report-total').filter({ hasText: name });
const region = (page: Page, name: string) => page.getByRole('region', { name });

const thisYear = Number(daysAgo(0).slice(0, 4));
/** Whole years in the past, so the tests mean the same on any day. */
const [last, before] = [thisYear - 1, thisYear - 2];

async function addWorkout(request: APIRequestContext, account: Account, date: string, kg: number) {
  const id = randomUUID();
  const start = new Date(`${date}T07:00:00`);
  const res = await request.post('/fitness/v1/workouts', {
    headers: account.headers,
    data: {
      id,
      title: `Bench ${date}`,
      local_date: date,
      started_at: start.toISOString(),
      ended_at: new Date(start.getTime() + 45 * 60_000).toISOString(),
      exercises: [{ exercise_id: BENCH, sets: [{ type: 'normal', weight_kg: kg, reps: 10 }] }],
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return id;
}

async function openAs(page: Page, account: Account, path: string) {
  await signInAs(page, account.email);
  await page.waitForLoadState('networkidle');
  await page.goto(path);
}

/** One workout in October, three in November (over two weeks, whatever weekday they fall on), one the year before. */
async function history(request: APIRequestContext) {
  const account = await newAccount(request);
  await addWorkout(request, account, `${before}-06-10`, 50);
  await addWorkout(request, account, `${last}-10-15`, 60);
  const ids: string[] = [];
  for (const [i, day] of ['10', '11', '17'].entries()) {
    ids.push(await addWorkout(request, account, `${last}-11-${day}`, 70 + i * 10));
  }
  return { account, best: ids[2]! };
}

test('a month’s report, and the ones beside it', async ({ page, request }) => {
  const { account, best } = await history(request);
  await openAs(page, account, `/fitness/reports/month/${last}-11-01`);
  await expect(h1(page)).toHaveText(`November ${last}`);
  await expect(total(page, 'Workouts')).toContainText('3');
  await expect(total(page, 'Workouts')).toContainText(`October ${last}: 1 (+200%)`);
  await expect(total(page, 'Volume')).toContainText('2,400 kg');
  await expect(total(page, 'Training Days')).toContainText('3 days');
  await expect(total(page, 'Longest Streak')).toContainText('2 weeks');
  await expect(
    region(page, 'Muscles')
      .getByText(/\d+% \(was \d+%\)/)
      .first(),
  ).toBeVisible();

  const record = region(page, 'Personal Records').getByRole('link', { name: /Heaviest weight.* 90 kg$/ });
  await expect(record).toHaveAttribute('href', `/fitness/workouts/${best}`);
  await expect(region(page, 'Top Exercises').getByRole('link').first()).toHaveAttribute(
    'href',
    `/fitness/exercises/${BENCH}`,
  );

  await page.getByRole('button', { name: 'Previous Month' }).click();
  await expect(h1(page)).toHaveText(`October ${last}`);
  await expect(total(page, 'Workouts')).toContainText(`September ${last}: 0`);
  await expect(page.getByRole('button', { name: 'Previous Month' })).toBeFocused();
  await page.getByRole('button', { name: 'Next Month' }).click();
  await expect(h1(page)).toHaveText(`November ${last}`);
  await expect(page).toHaveURL(new RegExp(`/month/${last}-11-01$`));
});

test('a year’s report, by month', async ({ page, request }) => {
  const { account } = await history(request);
  await openAs(page, account, `/fitness/reports/month/${last}-11-01`);
  await page.getByRole('button', { name: 'Year', exact: true }).click();
  await expect(h1(page)).toHaveText(String(last));
  await expect(total(page, 'Workouts')).toContainText(`${before}: 1 (+300%)`);
  await expect(total(page, 'Busiest Month')).toContainText('November');
  await expect(page.getByRole('img', { name: /Volume by month/ })).toHaveAccessibleName(
    /October 600 kg, November 2,400 kg/,
  );
  // Back to the month it came from.
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(h1(page)).toHaveText(`November ${last}`);
});

test('the next one stops at the present', async ({ page, request }) => {
  await openAs(page, await newAccount(request), `/fitness/reports/year/${last}-12-31`);
  const next = page.getByRole('button', { name: 'Next Year' });
  await next.click();
  await expect(h1(page)).toHaveText(String(thisYear));
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await next.click({ force: true });
  await expect(h1(page)).toHaveText(String(thisYear));
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Next Month' })).toHaveAttribute('aria-disabled', 'true');
  // Without a workout every part says so.
  await expect(page.getByText('No records this month.')).toBeVisible();
  await expect(page.getByText('No working sets this month.')).toBeVisible();
  await expect(page.getByText('No exercises this month.')).toBeVisible();
});

test('the list: months and years with workouts, and any month', async ({ page, request }) => {
  const { account } = await history(request);
  await openAs(page, account, '/fitness/reports');
  await expect(h1(page)).toHaveText('Reports');
  await expect(region(page, 'Months').getByRole('link')).toHaveText([
    new RegExp(`November ${last}.*3 workouts`),
    new RegExp(`October ${last}.*1 workout`),
    new RegExp(`June ${before}.*1 workout`),
  ]);
  await expect(region(page, 'Years').getByRole('link')).toHaveCount(2);
  await region(page, 'Years').getByRole('link').first().click();
  await expect(h1(page)).toHaveText(String(last));
  await page.getByRole('link', { name: 'Reports', exact: true }).click();
  await page.getByLabel('Month', { exact: true }).fill(`${before}-06`);
  await page.getByRole('button', { name: 'Open Report' }).click();
  await expect(h1(page)).toHaveText(`June ${before}`);
  await expect(total(page, 'Workouts')).toContainText('1');
});

test('a new account has no reports yet', async ({ page, request }) => {
  await openAs(page, await newAccount(request), '/fitness/reports');
  await expect(page.getByText('No workouts yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Report' })).toBeVisible();
});

test('addresses that aren’t a report', async ({ page, request }) => {
  await signInAs(page, (await newAccount(request)).email);
  for (const [path, says] of [
    [`week/${last}-11-01`, 'There’s no report at this address.'],
    ['month/november', 'There’s no report at this address.'],
    [`month/${last}-02-31`, 'There’s no report at this address.'],
    [`year/${thisYear + 1}-01-01`, 'That year hasn’t started yet.'],
  ] as const) {
    await page.waitForLoadState('networkidle');
    await page.goto(`/fitness/reports/${path}`);
    await expect(page.getByText(says)).toBeVisible();
    await expect(page.getByRole('link', { name: 'All Reports' })).toBeVisible();
  }
});

test('a report that can’t be loaded says so, and the others still open', async ({ page, request }) => {
  const { account } = await history(request);
  await page.route(
    (u) => u.pathname === '/fitness/v1/stats/report' && u.searchParams.get('date') === `${last}-10-01`,
    (r) => r.fulfill({ status: 400, json: { error: { code: 'x', message: 'Not now', request_id: 'x' } } }),
  );
  await openAs(page, account, `/fitness/reports/month/${last}-10-15`);
  await expect(page.getByRole('alert')).toHaveText('Not now');
  await page.getByRole('button', { name: 'Next Month' }).click();
  await expect(total(page, 'Workouts')).toContainText('3');
});
