import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * The rebuilt pages: nothing serious from axe in light and dark, and at 200%
 * text on a 320 px screen nothing scrolls sideways or loses its label.
 */
const email = process.env.E2E_EMAIL ?? 'e2e@example.test';
const password = process.env.E2E_PASSWORD ?? 'e2e-password-1234';

const PAGES = [
  '/macro',
  '/macro/diary',
  '/macro/recipes',
  '/macro/weight',
  '/macro/settings',
  '/fitness/settings',
  ...['password', 'devices', 'tokens', 'connections', 'webhooks', 'people'].map(
    (s) => `/macro/settings/${s}`,
  ),
];

async function signIn(page: Page) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
}

async function open(page: Page, path: string) {
  await page.waitForLoadState('networkidle');
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('main .spinner')).toHaveCount(0);
}

async function check(page: Page, what: string) {
  const { violations, incomplete } = await new AxeBuilder({ page }).analyze();
  const bad = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${what}: ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  expect(bad).toEqual([]);
  // A gradient behind text makes axe skip it: contrast in rows must really be measured.
  const skipped = incomplete
    .filter((v) => v.id === 'color-contrast')
    .flatMap((v) => v.nodes.map((n) => n.target.join(' ')))
    .filter((t) => t.includes('list'));
  expect(skipped, `${what}: not measured`).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`accessible in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/macro/settings');
    await expect(page.getByLabel('Email')).toBeVisible();
    await check(page, 'sign in');
    // A second device, so there's one to sign out.
    const other = await page.request.post('/v1/auth/login', {
      data: { email, password, device: { name: 'a11y', platform: 'other' }, client: 'app' },
    });
    expect(other.ok()).toBe(true);
    await signIn(page);
    for (const path of PAGES) {
      await open(page, path);
      await check(page, path);
    }
    await page.getByRole('button', { name: 'Account', exact: true }).click();
    await check(page, 'profile menu');
    await open(page, '/macro/diary');
    await page.getByRole('button', { name: 'Log Food' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByPlaceholder('Search foods').fill('banana raw');
    await expect(sheet.getByTestId('food-result').first()).toBeVisible();
    await check(page, 'log food');
    await sheet.getByTestId('food-result').first().click();
    await expect(sheet.getByLabel('Amount')).toBeVisible();
    await check(page, 'amount');
    await page.keyboard.press('Escape');
    await open(page, '/macro/settings/devices');
    await page
      .getByRole('button', { name: /^Sign Out / })
      .first()
      .click();
    await check(page, 'question');
  });
}

test('200% text on a small screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.style.fontSize = '200%';
    });
  });
  const fits = async (what: string) => {
    const over = await page.evaluate(() => {
      const cut = [...document.querySelectorAll<HTMLElement>('.sections a span, .app-button, h1')]
        .filter(
          (e) =>
            e.offsetParent && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline',
        )
        .map((e) => e.textContent);
      const outside = [...document.querySelectorAll<HTMLElement>('.sections a span')]
        .filter((e) => e.offsetParent && e.getBoundingClientRect().width > e.parentElement!.clientWidth)
        .map((e) => e.textContent);
      const sheet = document.querySelector('dialog[open]');
      const sideways = Math.max(
        document.documentElement.scrollWidth - window.innerWidth,
        sheet ? sheet.scrollWidth - sheet.clientWidth : 0,
      );
      return { sideways, cut, outside };
    });
    expect(over, what).toEqual({ sideways: 0, cut: [], outside: [] });
  };
  await page.goto('/macro/settings');
  await expect(page.getByLabel('Email')).toBeVisible();
  await fits('sign in');
  await signIn(page);
  for (const path of PAGES) {
    await open(page, path);
    await fits(path);
  }
  await open(page, '/macro/diary');
  await page.getByRole('button', { name: 'Log Food' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByPlaceholder('Search foods').fill('banana raw');
  await expect(sheet.getByTestId('food-result').first()).toBeVisible();
  await fits('log food');
  await sheet.getByTestId('food-result').first().click();
  await expect(sheet.getByLabel('Amount')).toBeVisible();
  await fits('amount');
});
