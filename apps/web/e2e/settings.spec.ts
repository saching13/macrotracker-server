import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

/** Settings: each area's own page, and the account's pages both share. */
const email = process.env.E2E_EMAIL ?? 'e2e@example.test';
const password = process.env.E2E_PASSWORD ?? 'e2e-password-1234';

async function signInAt(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
}
const dialog = (page: Page) => page.getByRole('alertdialog');
const row = (page: Page, text: string) => page.locator('.list-row').filter({ hasText: text });

test('signing out a device asks first', async ({ page, request }) => {
  const name = `Spare ${randomUUID().slice(0, 8)}`;
  const res = await request.post('/v1/auth/login', {
    data: { email, password, device: { name, platform: 'other' }, client: 'app' },
  });
  expect(res.ok()).toBe(true);
  await signInAt(page, '/macro/settings');
  await page.getByRole('link', { name: /Signed-In Devices/ }).click();
  await expect(page).toHaveURL(/\/macro\/settings\/devices$/);
  const signOut = page.getByRole('button', { name: `Sign Out ${name}` });
  await signOut.click();
  await expect(dialog(page)).toContainText(name);
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(row(page, name)).toBeVisible();
  await expect(signOut).toBeFocused();
  // Escape is Cancel too.
  await signOut.click();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(row(page, name)).toBeVisible();
  await signOut.click();
  await dialog(page).getByRole('button', { name: 'Sign Out' }).click();
  await expect(row(page, name)).toHaveCount(0);
});

test('revoking a token asks first, and says when it failed', async ({ page }) => {
  await signInAt(page, '/fitness/settings/tokens');
  const name = `Agent ${randomUUID().slice(0, 8)}`;
  await page.getByLabel('Token name').fill(name);
  await page.getByRole('switch', { name: 'Fitness: read' }).check();
  await page.getByRole('button', { name: 'Create Token' }).click();
  await expect(page.getByTestId('new-token')).toContainText('mt_pat_');
  const revoke = page.getByRole('button', { name: `Revoke ${name}` });

  await page.route('**/v1/tokens/*', (r) =>
    r.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'internal', message: 'Something broke', request_id: 'x' } }),
    }),
  );
  await revoke.click();
  await dialog(page).getByRole('button', { name: 'Revoke' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Something broke');
  await expect(row(page, name)).toBeVisible();

  await page.unroute('**/v1/tokens/*');
  await revoke.click();
  await dialog(page).getByRole('button', { name: 'Revoke' }).click();
  await expect(row(page, name)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('an unknown settings page has a way back', async ({ page }) => {
  await signInAt(page, '/macro/settings/nope');
  await expect(page.getByText('There’s no such settings page.')).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/macro\/settings$/);
});

test('without fitness on the server, nothing leads there and /fitness has a way out', async ({ page }) => {
  await page.route('**/fitness/v1/settings', (r) =>
    r.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'not_found', message: 'Not found', request_id: 'x' } }),
    }),
  );
  await signInAt(page, '/macro/settings');
  await expect(page.getByRole('link', { name: /Signed-In Devices/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Fitness' })).toHaveCount(0);
  await page.goto('/fitness');
  await expect(page.getByText('Fitness is switched off on this server.')).toBeVisible();
  await page.getByRole('link', { name: 'Open MacroTracker' }).click();
  await expect(page).toHaveURL(/\/macro$/);
});

const failWith = (status: number, message: string) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify({ error: { code: 'x', message, request_id: 'x' } }),
});

test('a new token stays on screen when the next one or a refresh fails', async ({ page }) => {
  await signInAt(page, '/macro/settings/tokens');
  const create = async (name: string) => {
    await page.getByLabel('Token name').fill(name);
    await page.getByRole('button', { name: 'Create Token' }).click();
  };
  const token = page.getByTestId('new-token');
  await create(`Keep ${randomUUID().slice(0, 8)}`);
  await expect(token).toBeInViewport();
  const value = await token.textContent();
  await page.route('**/v1/tokens', (r) => r.fulfill(failWith(400, 'Refused')));
  await create('Second');
  await expect(page.getByRole('alert').first()).toBeInViewport();
  await expect(token).toHaveText(value!);
  // Coming back to the tab refetches; that failing must not take the page away.
  await page.waitForLoadState('networkidle');
  await page.clock.install();
  await page.clock.fastForward(60_000);
  const refetch = page.waitForResponse('**/v1/tokens');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
  await refetch;
  await expect(token).toHaveText(value!);
  await expect(page.getByLabel('Token name')).toBeVisible();
});

test('Back closes an open question without doing it', async ({ page, request }) => {
  const name = `Back ${randomUUID().slice(0, 8)}`;
  await request.post('/v1/auth/login', {
    data: { email, password, device: { name, platform: 'other' }, client: 'app' },
  });
  await signInAt(page, '/macro/settings');
  await page.getByRole('link', { name: /Signed-In Devices/ }).click();
  await page.getByRole('button', { name: `Sign Out ${name}` }).click();
  await expect(dialog(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/macro\/settings$/);
  await expect(dialog(page)).toHaveCount(0);
  await page.goForward();
  await expect(row(page, name)).toBeVisible();
});

test('a member has no people page, and sees nothing of the account signed in before', async ({ page }) => {
  const member = `member-${randomUUID().slice(0, 8)}@example.test`;
  await signInAt(page, '/macro/settings');
  await expect(page.getByRole('link', { name: /People on This Server/ })).toBeVisible();
  await expect(row(page, 'Signed-In Devices').locator('.row-value')).toHaveText(/\d+/);
  await page.getByRole('button', { name: 'Sign Out' }).click();
  await page.getByRole('button', { name: 'Create an Account' }).click();
  await page.getByLabel('Email').fill(member);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  // Slow answers: anything shown before they arrive is the last account's.
  await page.route('**/v1/devices', async (r) => {
    await new Promise((done) => setTimeout(done, 1500));
    await r.continue();
  });
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page.getByRole('link', { name: /Signed-In Devices/ })).toBeVisible();
  await expect(row(page, 'Signed-In Devices').locator('.row-value')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /People on This Server/ })).toHaveCount(0);
  await expect(row(page, 'Signed-In Devices').locator('.row-value')).toHaveText('1');
  await page.goto('/macro/settings/people');
  await expect(page.getByText('There’s no such settings page.')).toBeVisible();
});

test('webhooks switched off: no row, and the page says so', async ({ page }) => {
  await page.route('**/v1/webhooks', (r) => r.fulfill(failWith(404, 'Not found')));
  await signInAt(page, '/macro/settings');
  await expect(row(page, 'Signed-In Devices').locator('.row-value')).toHaveText(/\d+/);
  await expect(page.getByRole('link', { name: /Webhooks/ })).toHaveCount(0);
  await page.goto('/macro/settings/webhooks');
  await expect(page.getByText('Webhooks are switched off on this server.')).toBeVisible();
});
