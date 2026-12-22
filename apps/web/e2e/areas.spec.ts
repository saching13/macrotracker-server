import { expect, type Page, test } from '@playwright/test';

/**
 * The web's two areas: /macro has only nutrition, /fitness only fitness. Old
 * addresses still work, and the profile button leads to Settings and Sign Out.
 */
const email = process.env.E2E_EMAIL ?? 'e2e@example.test';
const password = process.env.E2E_PASSWORD ?? 'e2e-password-1234';

async function signInAt(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
}

const sections = (page: Page) =>
  page.getByRole('navigation', { name: 'Sections' }).getByRole('link').allTextContents();
const account = (page: Page) => page.getByRole('button', { name: 'Account', exact: true });
const path = (page: Page) => {
  const u = new URL(page.url());
  return u.pathname + u.search + u.hash;
};

test('each area lists only its own places', async ({ page }) => {
  await signInAt(page, '/');
  await expect.poll(() => path(page)).toBe('/macro');
  expect(await sections(page)).toEqual(['Dashboard', 'Diary', 'Recipes', 'Weight']);
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness');
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
  expect(await sections(page)).toEqual(['Workout', 'History', 'Exercises', 'Progress']);
});

test('old addresses open the page that replaced them', async ({ page }) => {
  // Signed out on the way in: the address, with its date, survives signing in.
  await signInAt(page, '/diary?date=2026-12-01');
  await expect.poll(() => path(page)).toBe('/macro/diary?date=2026-12-01');
  for (const [from, to] of [
    ['/diary', '/macro/diary'],
    ['/recipes#shared', '/macro/recipes#shared'],
    ['/weight', '/macro/weight'],
    ['/settings', '/macro/settings'],
    ['/fitness/routines', '/fitness'],
    ['/fitness/progress#calendar', '/fitness/calendar'],
    ['/fitness/schedule', '/fitness/schedule'],
    ['/fitness/muscles', '/fitness/muscles'],
    ['/fitness/statistics', '/fitness/statistics'],
    ['/fitness/reports', '/fitness/reports'],
  ] as const) {
    await page.waitForLoadState('networkidle');
    await page.goto(from);
    await expect.poll(() => path(page)).toBe(to);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
});

test('Back after an old address leaves it, and a trailing slash works', async ({ page }) => {
  await signInAt(page, '/macro/weight');
  await page.waitForLoadState('networkidle');
  await page.goto('/diary');
  await expect.poll(() => path(page)).toBe('/macro/diary');
  await page.goBack();
  await expect.poll(() => path(page)).toBe('/macro/weight');
  await page.goto('/macro/diary/');
  await expect(
    page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Diary' }),
  ).toHaveAttribute('aria-current', 'page');
});

test('the only way between the areas is in Settings', async ({ page }) => {
  await signInAt(page, '/macro/settings');
  await page.getByRole('link', { name: 'Open Fitness' }).click();
  await expect.poll(() => path(page)).toBe('/fitness');
  await account(page).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect.poll(() => path(page)).toBe('/fitness/settings');
  await page.getByRole('link', { name: 'Open MacroTracker' }).click();
  await expect.poll(() => path(page)).toBe('/macro');
});

test('the profile menu: who is signed in, the keyboard, Settings and Sign Out', async ({ page }) => {
  await signInAt(page, '/macro/weight');
  const menu = page.getByRole('menu', { name: 'Account' });
  await account(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.menu-header')).toContainText(email);
  await expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Sign Out' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(account(page)).toBeFocused();

  // A click elsewhere closes it too.
  await account(page).click();
  await page.getByRole('heading', { level: 1 }).click({ position: { x: 4, y: 4 } });
  await expect(menu).toHaveCount(0);

  await account(page).click();
  await menu.getByRole('menuitem', { name: 'Settings' }).click();
  await expect.poll(() => path(page)).toBe('/macro/settings');
  await account(page).click();
  await menu.getByRole('menuitem', { name: 'Sign Out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});
