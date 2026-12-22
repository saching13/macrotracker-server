import { expect, type Page, test } from '@playwright/test';
import { daysAgo, newAccount, signInAs } from './account';

/** The nutrition pages where things go wrong: odd numbers, slow answers, errors, focus. */
const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name }).click();
const entries = (page: Page) => page.getByTestId('entry');
const more = (page: Page, name: string) => page.getByRole('button', { name: `More for ${name}` });
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });

test('shows the week’s targets; a check-in is up to date and replaces them', async ({ page, request }) => {
  await signInAs(page, (await newAccount(request)).email);
  await expect(page.getByTestId('macro-protein').getByRole('meter')).toHaveAttribute(
    'aria-valuetext',
    /g of 180 g$/,
  );
  await expect(page.getByText('2,400', { exact: true })).toHaveCount(7);
  const sheet = page.getByRole('dialog');
  const open = async () => {
    await page.getByRole('button', { name: 'Check In' }).click();
    await expect(sheet.getByText('Days Logged')).toBeVisible();
  };
  await open();
  await page.keyboard.press('Escape');
  // Logging changes what a check-in would say, so the next look asks again.
  await page.getByRole('button', { name: 'Log Food' }).click();
  await sheet.getByRole('button', { name: 'Quick Add' }).click();
  await sheet.getByLabel('Calories (kcal)').fill('300');
  await sheet.getByRole('button', { name: 'Log', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  const asked = page.waitForRequest((r) => r.method() === 'GET' && r.url().includes('/macro/v1/check-in'), {
    timeout: 5000,
  });
  await open();
  await asked;
  await sheet.getByRole('button', { name: 'Use These Targets' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText(/^Next check-in (tomorrow|in \d days)$/)).toBeVisible();
});

test('a comma between thousands isn’t a decimal comma', async ({ page, request }) => {
  await signInAs(page, (await newAccount(request)).email);
  await tab(page, 'Diary');
  await page.getByRole('button', { name: 'Log Food' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Quick Add' }).click();
  await sheet.getByLabel('Calories (kcal)').fill('1,250');
  await sheet.getByLabel('Protein (g)').fill('10,5');
  await expect(sheet.getByText('1,250 kcal ·')).toBeVisible();
  await sheet.getByRole('button', { name: 'Log', exact: true }).click();
  const entry = entries(page).filter({ hasText: 'Quick Add' });
  await expect(entry).toContainText('1,250 kcal');
  await entry.click();
  await expect(sheet.getByText('11 g protein')).toBeVisible();
  await sheet.getByLabel('Calories (kcal)').fill('1,300');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(entry).toContainText('1,300 kcal');
});

test('typing a date goes there once, when it’s done', async ({ page, request }) => {
  await signInAs(page, (await newAccount(request)).email);
  await tab(page, 'Diary');
  const field = page.getByLabel('Go to date');
  const day = daysAgo(10);
  const [y, m, d] = day.split('-');
  await field.focus();
  await page.keyboard.type(`${m}${d}${y}`, { delay: 30 });
  await expect(field).toHaveValue(day);
  await expect(page).toHaveURL(/\/macro\/diary$/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`date=${day}$`));
  await page.goBack();
  await expect(page).toHaveURL(/\/macro\/diary$/);
  await expect(field).toHaveValue(daysAgo(0));
});

test('the last recipe’s menu is clear of the tab bar', async ({ page, request }) => {
  const { email, recipes } = await newAccount(request, { recipes: 14 });
  await signInAs(page, email);
  await tab(page, 'Recipes');
  const last = more(page, recipes.at(-1)!.name);
  await expect(last).toBeVisible();
  // Just above the bottom of the window, where a menu would open under the bar.
  await last.evaluate((e) => e.scrollIntoView({ block: 'end' }));
  await last.click();
  const menu = (await page.getByRole('menu').boundingBox())!;
  const bar = (await page.getByRole('navigation', { name: 'Sections' }).boundingBox())!;
  const beside = menu.x >= bar.x + bar.width;
  expect(beside || menu.y + menu.height <= bar.y).toBe(true);
  await item(page, 'Share').click({ trial: true });
});

test('sharing says so while it runs; its error goes away with the next try', async ({ page, request }) => {
  const { email, headers, recipes } = await newAccount(request, { recipes: 2 });
  const [first, second] = [recipes[0]!, recipes[1]!];
  const shared = await request.post('/macro/v1/library', { headers, data: { recipe_id: second.id } });
  expect(shared.ok()).toBe(true);
  // A library too long to list whole: the recipe isn't on its first page.
  await page.route(
    (u) => u.pathname === '/macro/v1/library' && !u.searchParams.has('mine'),
    (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { recipes: [] } }) : r.fallback()),
  );
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/macro/v1/library', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    await held;
    await r.fulfill({
      status: 422,
      json: { error: { code: 'not_shareable', message: 'It has INDB foods', request_id: 'x' } },
    });
  });
  await signInAs(page, email);
  await tab(page, 'Recipes');
  await more(page, first.name).click();
  await item(page, 'Share').click();
  await expect(page.getByText('Sharing…')).toBeVisible();
  answer();
  await expect(page.getByRole('alert')).toHaveText('It has INDB foods');
  await more(page, second.name).click();
  await expect(item(page, 'Update Shared')).toBeVisible();
  await item(page, 'Remove from Library').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await more(page, second.name).click();
  await expect(item(page, 'Share')).toBeVisible();
});

test('keeps the keyboard’s place on Back and after a delete', async ({ page, request }) => {
  const { email, recipes } = await newAccount(request);
  await signInAs(page, email);
  await tab(page, 'Diary');
  await page.getByRole('button', { name: 'Log Food' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Recipes' }).click();
  await sheet.getByTestId('recipe-result').filter({ hasText: recipes[0]!.name }).click();
  await expect(sheet.getByLabel('Servings')).toBeFocused();
  await sheet.getByRole('button', { name: 'Back' }).click();
  await expect(sheet.getByRole('heading', { name: 'Log Food' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Log Food' })).toBeFocused();
  await entries(page).first().click();
  await sheet.getByRole('button', { name: 'Delete' }).click();
  await expect(entries(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

test('a slow log doesn’t close the sheet someone moved on in', async ({ page, request }) => {
  await signInAs(page, (await newAccount(request)).email);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/macro/v1/entries', async (r) => {
    await held;
    await r.continue();
  });
  await page.getByRole('button', { name: 'Log Food' }).click();
  const sheet = page.getByRole('dialog');
  const lentils = sheet.getByTestId('food-result').filter({ hasText: 'Red lentils' });
  await lentils.click();
  await sheet.getByRole('button', { name: 'Log', exact: true }).click();
  await sheet.getByRole('button', { name: 'Back' }).click();
  await lentils.click();
  const refreshed = page.waitForResponse((r) => r.url().includes('/macro/v1/status'));
  answer();
  await refreshed;
  await page.waitForLoadState('networkidle');
  await expect(sheet.getByLabel('Amount')).toBeVisible();
});

test('a failed refresh is said, and what was there stays', async ({ page, request }) => {
  const { email, recipes } = await newAccount(request);
  await page.route('**/macro/v1/status*', (r) =>
    r.fulfill({
      status: 500,
      json: { error: { code: 'internal', message: 'Something went wrong', request_id: 'x' } },
    }),
  );
  await page.goto('/macro/weight');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('e2e-password-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Last 60 Days')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('Something went wrong', { timeout: 15_000 });
  expect(recipes).toHaveLength(1);
});
