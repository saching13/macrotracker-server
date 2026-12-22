import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page, test } from '@playwright/test';
import { openSettings } from './helpers';

/**
 * plan-11 S5 exit: sign in → log food → the dashboard updates → edit and
 * delete. The account is seeded the way a phone would (a sync bootstrap), so
 * the dashboard has a trend and the diary has targets to compare against.
 */
const email = process.env.E2E_EMAIL ?? 'e2e@example.test';
const password = process.env.E2E_PASSWORD ?? 'e2e-password-1234';

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function seed(request: APIRequestContext) {
  const login = await request.post('/v1/auth/login', {
    data: { email, password, device: { name: 'e2e phone', platform: 'other' }, client: 'app' },
  });
  expect(login.ok(), await login.text()).toBe(true);
  const { access_token } = (await login.json()) as { access_token: string };
  const now = new Date().toISOString();
  const goalId = randomUUID();
  const rows: { table: string; row: Record<string, unknown> }[] = [
    {
      table: 'user_profile',
      row: {
        id: 'me',
        sex: 'female',
        birth_date: '1990-04-12',
        height_cm: 168,
        activity_seed: 'lightly_active',
        unit_mass: 'kg',
        unit_energy: 'kcal',
        created_at: now,
      },
    },
    {
      table: 'goals',
      row: {
        id: goalId,
        goal_type: 'lose',
        start_date: daysAgo(14),
        start_weight_kg: 72,
        target_weight_kg: 66,
        rate_value: 0.5,
        rate_unit: 'mass_per_week',
        status: 'active',
        created_at: now,
        ended_at: null,
      },
    },
  ];
  rows.push({
    table: 'programs',
    row: {
      id: randomUUID(),
      goal_type: 'lose',
      rate_value: 0.5,
      rate_unit: 'mass_per_week',
      diet_style: 'custom',
      protein_policy: 'g_per_kg_bodyweight',
      custom_protein_pct: 30,
      custom_carb_pct: 40,
      custom_fat_pct: 30,
      program_style: 'coached',
      macro_style: 'custom',
      protein_level: 'moderate',
      day_plan: null,
      calorie_floor: 'standard',
      training: 'none',
      goal_id: goalId,
      started_at: `${daysAgo(14)}T08:00:00.000Z`,
      active: 1,
    },
  });
  for (let weekday = 1; weekday <= 7; weekday++) {
    rows.push({
      table: 'targets',
      row: {
        id: randomUUID(),
        effective_date: daysAgo(14),
        kcal: 1655,
        protein_g: 124,
        carb_g: 165,
        fat_g: 55,
        expenditure_estimate: 2200,
        generated_at: `${daysAgo(14)}T08:00:00.000Z`,
        reason: 'initial',
        weekday,
      },
    });
  }
  for (let i = 14; i >= 1; i--) {
    rows.push({
      table: 'weight_entries',
      row: {
        id: randomUUID(),
        local_date: daysAgo(i),
        weight_kg: 72 - (14 - i) * 0.07,
        source: 'manual',
        health_uuid: null,
        created_at: now,
      },
    });
  }
  const res = await request.post('/macro/v1/sync/bootstrap', {
    headers: { authorization: `Bearer ${access_token}` },
    data: { schema_version: 11, rows },
  });
  expect(res.ok(), await res.text()).toBe(true);
}

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

/** A tab in the tab bar. */
const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name }).click();

const kcalToday = (page: Page) => page.getByTestId('macro-kcal').locator('.value');

test.beforeAll(async ({ request }) => {
  await seed(request);
});

test('sign in, log a food, see the dashboard follow, edit and delete it', async ({ page }) => {
  await signIn(page);
  await expect(page.getByText('Trend weight').first()).toBeVisible();
  await expect(kcalToday(page)).toHaveText(/^0\b/);

  // Log 120 g of a USDA food.
  await tab(page, 'Diary');
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await page.getByRole('button', { name: 'Log food' }).click();
  const sheet = page.getByRole('dialog', { name: 'Log food' });
  await sheet.getByPlaceholder('Search foods').fill('banana raw');
  await sheet.getByTestId('food-result').filter({ hasText: 'Bananas, raw' }).first().click();
  const amount = page.getByRole('dialog').getByLabel('Amount');
  await amount.fill('120');
  await page.getByRole('dialog').getByRole('button', { name: 'Log', exact: true }).click();

  const entry = page.getByTestId('entry').filter({ hasText: 'Bananas, raw' });
  await expect(entry).toBeVisible();
  await expect(entry).toContainText('120 g');
  // USDA bananas: 89 kcal per 100 g.
  await expect(entry).toContainText('107');

  // The dashboard shows it.
  await tab(page, 'Dashboard');
  await expect(kcalToday(page)).toHaveText(/^107\b/);

  // Double it in the diary.
  await tab(page, 'Diary');
  await page.getByTestId('entry').filter({ hasText: 'Bananas, raw' }).click();
  await page.getByRole('dialog').getByLabel('Amount').fill('240');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('entry').filter({ hasText: 'Bananas, raw' })).toContainText('214');

  // Quick add, then delete the banana.
  await page.getByRole('button', { name: 'Log food' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Quick add' }).click();
  await page.getByRole('dialog').getByLabel('Calories (kcal)').fill('300');
  await page.getByRole('dialog').getByRole('button', { name: 'Log', exact: true }).click();
  await expect(page.getByTestId('entry').filter({ hasText: 'Quick Add' })).toContainText('300');

  await page.getByTestId('entry').filter({ hasText: 'Bananas, raw' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByTestId('entry').filter({ hasText: 'Bananas, raw' })).toHaveCount(0);

  await tab(page, 'Dashboard');
  await expect(kcalToday(page)).toHaveText(/^300\b/);

  // Clean up for the next project's run.
  await tab(page, 'Diary');
  await page.getByTestId('entry').filter({ hasText: 'Quick Add' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByTestId('entry')).toHaveCount(0);
});

test('logs from the Dashboard; Back keeps the search; an empty amount can’t be saved', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: 'Log Food' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByPlaceholder('Search foods')).toBeFocused();
  await sheet.getByPlaceholder('Search foods').fill('banana raw');
  const result = sheet.getByTestId('food-result').filter({ hasText: 'Bananas, raw' }).first();
  await result.click();
  await sheet.getByRole('button', { name: 'Back' }).click();
  await expect(sheet.getByPlaceholder('Search foods')).toHaveValue('banana raw');
  await result.click();
  await sheet.getByLabel('Amount').fill('50,5');
  await sheet.getByRole('button', { name: 'Log', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(kcalToday(page)).toHaveText(/^45\b/);

  await tab(page, 'Diary');
  const entry = page.getByTestId('entry').filter({ hasText: 'Bananas, raw' });
  await expect(entry).toContainText('50.5 g');
  await entry.click();
  await sheet.getByLabel('Amount').fill('');
  await expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Delete' }).click();
  await expect(entry).toHaveCount(0);
});

test('the diary goes to a day by its date, and back to today', async ({ page }) => {
  await signIn(page);
  await tab(page, 'Diary');
  await expect(page.getByRole('button', { name: 'Today' })).toHaveCount(0);
  await page.getByLabel('Go to date').fill(daysAgo(10));
  await expect(page).toHaveURL(new RegExp(`/macro/diary\\?date=${daysAgo(10)}$`));
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.getByLabel('Go to date')).toHaveValue(daysAgo(9));
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page).toHaveURL(/\/macro\/diary$/);
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
});

test('shows the week’s targets, and a check-in replaces them', async ({ page }) => {
  await signIn(page);
  await expect(page.getByTestId('macro-protein').getByRole('meter')).toHaveAttribute(
    'aria-valuetext',
    /g of 124 g$/,
  );
  await expect(page.getByText('1,655', { exact: true })).toHaveCount(7);
  await page.getByRole('button', { name: 'Check In' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Days Logged')).toBeVisible();
  await sheet.getByRole('button', { name: 'Use These Targets' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText(/^Next check-in (tomorrow|in \d days)$/)).toBeVisible();
});

test('a session survives a reload, and signing out ends it', async ({ page }) => {
  await signIn(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await openSettings(page);
  await page.getByRole('button', { name: 'Sign Out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('logs a weigh-in and makes an access token', async ({ page }) => {
  await signIn(page);
  await tab(page, 'Weight');
  await page.getByLabel('Weight (kg)').fill('70,5');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText('70.5 kg')).toBeVisible();
  await page.getByRole('button', { name: /Delete the weigh-in on Today/ }).click();
  await expect(page.getByText('70.5 kg')).toHaveCount(0);

  await openSettings(page);
  await page.getByRole('link', { name: /Access Tokens/ }).click();
  await page.getByLabel('Token name').fill(`e2e ${test.info().project.name}`);
  await page.getByRole('button', { name: 'Create Token' }).click();
  await expect(page.getByTestId('new-token')).toContainText('mt_pat_');
});

test('the two weight units are separate', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  const nutrition = page.getByLabel('Weight and Height');
  await nutrition.selectOption('lb');
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness/settings');
  await expect(page.getByLabel('Weight', { exact: true })).toHaveValue('kg');
  await page.goto('/macro/settings');
  await expect(nutrition).toHaveValue('lb');
  await nutrition.selectOption('kg');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(nutrition).toHaveValue('kg');
});

test('webhooks: secrets stay shown per hook; delete and a new secret ask first', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  await page.getByRole('link', { name: /Webhooks/ }).click();
  const run = randomUUID().slice(0, 8);
  // Private addresses on the stack's network: allowed by default.
  const urls = [`http://auth:9999/hook-${run}-a`, `http://auth:9999/hook-${run}-b`];
  for (const url of urls) {
    await page.getByLabel('Webhook address').fill(url);
    await page.getByRole('button', { name: 'Add Webhook' }).click();
    await expect(page.getByTestId('webhook').filter({ hasText: url })).toBeVisible();
  }
  const hook = (url: string) => page.getByRole('group', { name: `Webhook to ${url}` });
  // Both secrets still shown: adding the second didn't hide the first.
  const secrets = page.getByTestId('webhook-secret');
  await expect(secrets).toHaveCount(2);
  const first = await secrets.first().textContent();

  // A new secret asks first; cancelling changes nothing.
  await hook(urls[0]!).getByRole('button', { name: 'New Secret' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('Replace the Signing Secret?');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(secrets.first()).toHaveText(first!);
  await hook(urls[0]!).getByRole('button', { name: 'New Secret' }).click();
  await confirm.getByRole('button', { name: 'Replace' }).click();
  await expect(secrets.first()).not.toHaveText(first!);
  await expect(secrets).toHaveCount(2);

  // Delete asks first too.
  for (const url of urls) {
    await hook(url).getByRole('button', { name: 'Delete Webhook' }).click();
    await expect(confirm).toContainText('Delete This Webhook?');
    await expect(page.getByTestId('webhook').filter({ hasText: url })).toBeVisible();
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('webhook').filter({ hasText: url })).toHaveCount(0);
  }
});
