import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { type Account, daysAgo, newAccount, signInAs } from './account';

/** Measurements: the chart, the latest values, and adding, changing and deleting a day's entry. */
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });
const rows = (page: Page) => page.getByTestId('measurement');
const sheet = (page: Page) => page.getByRole('dialog');
const field = (page: Page, name: string) => sheet(page).getByLabel(name, { exact: true });
const save = (page: Page) => sheet(page).getByRole('button', { name: 'Save' });
const latest = (page: Page) => page.getByTestId('measure-latest');

/** "Mon, Dec 21", with the year when it isn't this one. */
const dayName = (date: string) => {
  const text = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
  return date.slice(0, 4) === daysAgo(0).slice(0, 4) ? text : `${text}, ${date.slice(0, 4)}`;
};

async function send(
  request: APIRequestContext,
  { headers }: Account,
  method: 'PATCH' | 'PUT',
  path: string,
  data: unknown,
) {
  const res = await request.fetch(path, { method, headers, data });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
}
const put = (request: APIRequestContext, account: Account, date: string, values: Record<string, number>) =>
  send(request, account, 'PUT', `/fitness/v1/body-measurements/${date}`, values);
const read = (request: APIRequestContext, { headers }: Account, date: string) =>
  request.get(`/fitness/v1/body-measurements/${date}`, { headers });

async function openAs(page: Page, account: Account, path = '/fitness/measures') {
  await signInAs(page, account.email);
  await page.waitForLoadState('networkidle');
  await page.goto(path);
}

test('a new account: weight from MacroTracker, and nothing else yet', async ({ page, request }) => {
  await openAs(page, await newAccount(request));
  await expect(h1(page)).toHaveText('Measurements');
  await expect(page.getByRole('link', { name: 'Progress', exact: true }).last()).toHaveAttribute(
    'href',
    '/fitness/progress',
  );
  await expect(page.getByText('No entries yet.')).toBeVisible();
  await expect(latest(page)).toContainText('81.09 kg');
  // The only way to the other area is in Settings.
  await expect(page.locator('main a[href^="/macro"]')).toHaveCount(0);
  await page.getByLabel('Measurement', { exact: true }).selectOption('Waist');
  await expect(latest(page)).toHaveText('No waist measurements yet.');
});

test('add, change and delete an entry, in inches', async ({ page, request }) => {
  const account = await newAccount(request);
  await send(request, account, 'PATCH', '/fitness/v1/settings', { unit_weight: 'lb', unit_length: 'in' });
  const other = daysAgo(3);
  await put(request, account, other, { lean_mass_kg: 60.3, waist_cm: 80.3, neck_cm: 38.1 });
  await openAs(page, account);

  await page.getByRole('button', { name: 'Add Entry' }).click();
  await expect(sheet(page)).toHaveAccessibleName('New Entry');
  await expect(save(page)).toBeDisabled();
  await field(page, 'Date').fill(daysAgo(1));
  await field(page, 'Waist').fill('32');
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText(dayName(daysAgo(1)));
  await expect(rows(page).first()).toContainText('Waist 32 in');
  const added = (await (await read(request, account, daysAgo(1))).json()) as Record<string, unknown>;
  expect(added).toMatchObject({ waist_cm: 81.28, bf_percent: null, neck_cm: null });

  // What isn't touched stays exactly as stored, and what's emptied goes.
  await rows(page).nth(1).click();
  await expect(sheet(page)).toHaveAccessibleName('Edit Entry');
  await expect(field(page, 'Lean Mass')).toHaveValue('132.94');
  await field(page, 'Body Fat').fill('18,5');
  await field(page, 'Neck').fill('');
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await (await read(request, account, other)).json()).toMatchObject({
    lean_mass_kg: 60.3,
    waist_cm: 80.3,
    bf_percent: 18.5,
    neck_cm: null,
  });

  // To a date without an entry, it moves.
  await rows(page).nth(1).click();
  await field(page, 'Date').fill(daysAgo(5));
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await (await read(request, account, daysAgo(5))).json()).toMatchObject({
    lean_mass_kg: 60.3,
    waist_cm: 80.3,
  });
  expect((await read(request, account, other)).status()).toBe(404);

  await rows(page).nth(1).click();
  await sheet(page).getByRole('button', { name: 'Delete Entry' }).click();
  const alert = page.getByRole('alertdialog');
  await expect(alert).toContainText(`Delete the entry for ${dayName(daysAgo(5))}?`);
  await alert.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet(page)).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Delete Entry' }).click();
  await alert.getByRole('button', { name: 'Delete Entry' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
  await expect(h1(page)).toBeFocused();
});

test('a date that has an entry is edited, not replaced', async ({ page, request }) => {
  const account = await newAccount(request);
  const [taken, mine] = [daysAgo(2), daysAgo(4)];
  await put(request, account, taken, { waist_cm: 95, bf_percent: 20 });
  await put(request, account, mine, { waist_cm: 90, neck_cm: 40 });
  await openAs(page, account);

  await page.getByRole('button', { name: 'Add Entry' }).click();
  await field(page, 'Chest').fill('101');
  await field(page, 'Date').fill(taken);
  await expect(sheet(page).getByRole('status')).toContainText(`${dayName(taken)} already has an entry`);
  await expect(field(page, 'Waist')).toHaveValue('95');
  await expect(field(page, 'Chest')).toHaveValue('101');
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await (await read(request, account, taken)).json()).toMatchObject({
    waist_cm: 95,
    bf_percent: 20,
    chest_cm: 101,
  });

  // From another entry: that one stays.
  await rows(page)
    .filter({ hasText: dayName(mine) })
    .click();
  await field(page, 'Date').fill(taken);
  await expect(sheet(page).getByRole('status')).toContainText(`${dayName(mine)} stays as it was`);
  await expect(field(page, 'Neck')).toHaveValue('');
  await expect(save(page)).toBeDisabled();
  await field(page, 'Neck').fill('41');
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await (await read(request, account, taken)).json()).toMatchObject({ waist_cm: 95, neck_cm: 41 });
  expect(await (await read(request, account, mine)).json()).toMatchObject({ waist_cm: 90, neck_cm: 40 });
});

test('a value that would be replaced is named first', async ({ page, request }) => {
  const account = await newAccount(request);
  const taken = daysAgo(2);
  await put(request, account, taken, { waist_cm: 95, neck_cm: 40 });
  await openAs(page, account);
  await page.getByRole('button', { name: 'Add Entry' }).click();
  await field(page, 'Waist').fill('80');
  await field(page, 'Date').fill(taken);
  await expect(sheet(page).getByRole('status')).toContainText('Saving replaces Waist 95 cm.');

  // Emptied here, looked at another date, and back: still emptied.
  await field(page, 'Neck').fill('');
  await field(page, 'Date').fill(daysAgo(3));
  await field(page, 'Date').fill(taken);
  await expect(field(page, 'Neck')).toHaveValue('');
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await (await read(request, account, taken)).json()).toMatchObject({ waist_cm: 80, neck_cm: null });
});

test('a move that stops halfway can be finished', async ({ page, request }) => {
  const account = await newAccount(request);
  const [from, to] = [daysAgo(4), daysAgo(6)];
  await put(request, account, from, { waist_cm: 90.2 });
  await openAs(page, account);
  await rows(page).first().click();
  await field(page, 'Date').fill(to);
  const old = `**/fitness/v1/body-measurements/${from}`;
  await page.route(old, (r) => (r.request().method() === 'DELETE' ? r.abort() : r.continue()));
  await save(page).click();
  await expect(sheet(page).getByRole('alert')).toContainText(`${dayName(from)} couldn’t be deleted`);
  await expect(sheet(page).getByRole('button', { name: 'Delete Entry' })).toHaveCount(0);
  await page.unroute(old);
  await sheet(page).getByRole('button', { name: 'Try Again' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
  expect((await read(request, account, from)).status()).toBe(404);
  expect(await (await read(request, account, to)).json()).toMatchObject({ waist_cm: 90.2 });
});

test('an entry from another device meanwhile isn’t wiped', async ({ page, request }) => {
  const account = await newAccount(request);
  await openAs(page, account);
  await page.getByRole('button', { name: 'Add Entry' }).click();
  await field(page, 'Waist').fill('80');
  await put(request, account, daysAgo(0), { neck_cm: 40 });
  await save(page).click();
  await expect(sheet(page).getByRole('alert')).toContainText('has an entry since you opened this');
  await expect(field(page, 'Neck')).toHaveValue('40');
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await (await read(request, account, daysAgo(0))).json()).toMatchObject({
    waist_cm: 80,
    neck_cm: 40,
  });
});

test('what can’t be saved, and leaving with changes', async ({ page, request }) => {
  const account = await newAccount(request);
  await put(request, account, daysAgo(1), { waist_cm: 80 });
  await openAs(page, account);
  const alert = page.getByRole('alertdialog');

  await rows(page).first().click();
  await field(page, 'Waist').fill('');
  await expect(save(page)).toBeDisabled();
  await field(page, 'Waist').fill('8o');
  await expect(field(page, 'Waist')).toHaveAttribute('aria-invalid', 'true');
  await save(page).click();
  await expect(sheet(page).getByRole('alert')).toHaveText('Waist: enter a number');
  await field(page, 'Waist').fill('81');
  await field(page, 'Date').fill(daysAgo(-1));
  await expect(sheet(page).getByText('A future date can’t be saved.')).toBeVisible();
  await expect(save(page)).toBeDisabled();

  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await alert.getByRole('button', { name: 'Cancel' }).click();
  await expect(field(page, 'Waist')).toHaveValue('81');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await alert.getByRole('button', { name: 'Discard' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(rows(page).first()).toContainText('Waist 80 cm');

  // Without changes nothing is asked.
  await rows(page).first().click();
  await expect(field(page, 'Waist')).toHaveValue('80');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(sheet(page)).toHaveCount(0);
});

test('the chart: its measurement, ranges and goal', async ({ page, request }) => {
  const account = await newAccount(request);
  await send(request, account, 'PATCH', '/fitness/v1/settings', {
    goal_weight_min_kg: 74,
    goal_weight_max_kg: 76,
  });
  for (const [ago, cm] of [
    [400, 90],
    [250, 88],
    [150, 86],
    [20, 84],
    [2, 83],
  ] as const) {
    await put(request, account, daysAgo(ago), { waist_cm: cm });
  }
  await openAs(page, account);
  await expect(page.getByLabel('Measurement', { exact: true })).toHaveValue('waist_cm');
  await expect(latest(page)).toContainText('83 cm');
  const chart = page.getByRole('img', { name: /^Waist: / });
  await expect(chart).toHaveAccessibleName(/2 measurements/);
  const range = page.getByRole('group', { name: 'Range' });
  for (const [name, n] of [
    ['6M', 3],
    ['1Y', 4],
    ['All', 5],
  ] as const) {
    await range.getByRole('button', { name, exact: true }).click();
    await expect(chart).toHaveAccessibleName(new RegExp(`${n} measurements`));
  }

  const row = page.getByRole('button', { name: /^Weight/ });
  await expect(row).toContainText('81.09 kg');
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(latest(page)).toBeFocused();
  await expect(page.getByRole('img', { name: /^Weight: 14 weigh-ins/ })).toBeVisible();
  await expect(page.getByText('The band is your goal: 74 kg – 76 kg.')).toBeVisible();
});

test('a failed load is said, and weight failing doesn’t hide the rest', async ({ page, request }) => {
  const account = await newAccount(request);
  await put(request, account, daysAgo(1), { waist_cm: 80 });
  await page.route(
    (u) => u.pathname === '/macro/v1/weights',
    (r) => r.fulfill({ status: 400, json: { error: { code: 'x', message: 'Not now', request_id: 'x' } } }),
  );
  await openAs(page, account);
  await expect(page.getByRole('alert')).toHaveText('Not now');
  await expect(rows(page)).toHaveCount(1);
  await expect(latest(page)).toContainText('80 cm');
});

test('switched off in Settings', async ({ page, request }) => {
  const account = await newAccount(request);
  await send(request, account, 'PATCH', '/fitness/v1/settings', { modules: { body: false } });
  await openAs(page, account);
  await expect(page.getByText('Measurements are off.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Entry' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Open Settings' })).toHaveAttribute(
    'href',
    '/fitness/settings',
  );
});
