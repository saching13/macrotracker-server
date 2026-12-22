import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { daysAgo, newAccount, password, signInAs } from './account';
import { fitnessAccount } from './fitness-account';

/**
 * The rebuilt pages: nothing serious from axe in light and dark, and at 200%
 * text on a 320 px screen nothing scrolls sideways or loses its label.
 */
const email = process.env.E2E_EMAIL ?? 'e2e@example.test';

const PAGES = [
  '/macro/settings',
  '/fitness/settings',
  ...['password', 'devices', 'tokens', 'connections', 'webhooks', 'people'].map(
    (s) => `/macro/settings/${s}`,
  ),
];

const NUTRITION = ['/macro', '/macro/diary', '/macro/recipes', '/macro/weight'];

/** Every sheet and menu of the nutrition pages, for an account with data in each. */
async function eachSheet(page: Page, look: (what: string) => Promise<void>) {
  const sheet = page.getByRole('dialog');
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  };
  await open(page, '/macro');
  await page.getByRole('button', { name: 'Check In' }).click();
  await expect(sheet.getByText('Days Logged')).toBeVisible();
  await look('check-in');
  await close();

  await open(page, '/macro/diary');
  await page.getByTestId('entry').first().click();
  await expect(sheet.getByLabel('Amount')).toBeVisible();
  await look('edit entry');
  await close();
  await page.getByRole('button', { name: 'Log Food' }).click();
  await sheet.getByRole('button', { name: 'Quick Add' }).click();
  await expect(sheet.getByLabel('Protein (g)')).toBeVisible();
  await look('quick add');
  await sheet.getByRole('button', { name: 'Recipes' }).click();
  await expect(sheet.getByTestId('recipe-result').first()).toBeVisible();
  await look('log a recipe');
  await sheet.getByRole('button', { name: 'Search' }).click();
  await sheet.getByPlaceholder('Search foods').fill('banana raw');
  await expect(sheet.getByTestId('food-result').first()).toBeVisible();
  await look('log food');
  await sheet.getByTestId('food-result').first().click();
  await expect(sheet.getByLabel('Amount')).toBeVisible();
  await look('amount');
  await close();

  await open(page, '/macro/recipes');
  await page
    .getByRole('button', { name: /^More for / })
    .first()
    .click();
  await look('recipe menu');
  await page.keyboard.press('Escape');
  await page.getByTestId('shared-recipe').first().click();
  await expect(sheet.getByText('Ingredients')).toBeVisible();
  await look('shared recipe');
  await close();
}

/** The rebuilt fitness pages, for an account with something on each. */
const fitnessPages = (a: Awaited<ReturnType<typeof fitnessAccount>>) => [
  '/fitness',
  '/fitness/schedule',
  '/fitness/workouts',
  `/fitness/workouts/${a.workout}`,
  `/fitness/workouts/${a.workout}/edit`,
  '/fitness/workouts/new',
  '/fitness/calendar',
  '/fitness/routines/new',
  `/fitness/routines/${a.routines[0]}`,
  '/fitness/gyms',
  '/fitness/gyms/new',
  `/fitness/gyms/${a.gym}`,
  '/fitness/exercises',
  `/fitness/exercises/${a.bench}`,
  '/fitness/progress',
  '/fitness/muscles',
  '/fitness/statistics',
  '/fitness/measures',
  '/fitness/reports',
  `/fitness/reports/year/${daysAgo(0).slice(0, 4)}-01-01`,
  '/fitness/import',
];

/** Their menus and sheets. */
async function eachFitnessSheet(
  page: Page,
  a: Awaited<ReturnType<typeof fitnessAccount>>,
  look: (what: string) => Promise<void>,
) {
  const sheet = page.getByRole('dialog');
  const menu = async (name: string | RegExp, what: string) => {
    await page.getByRole('button', { name }).first().click();
    await expect(page.getByRole('menu')).toBeVisible();
    await look(what);
  };
  await open(page, '/fitness');
  await menu('Session options', 'session menu');
  await page.getByRole('menuitem', { name: /^Move/ }).click();
  await expect(sheet).toBeVisible();
  await look('move session');
  await page.keyboard.press('Escape');
  await menu('Upper / Lower folder options', 'folder menu');
  await page.keyboard.press('Escape');
  await menu('Lower and Conditioning options', 'routine menu');
  await page.getByRole('menuitem', { name: 'Move to Folder' }).click();
  await look('move to folder');

  await open(page, `/fitness/workouts/${a.workout}`);
  await menu('Workout options', 'workout menu');
  await page.getByRole('menuitem', { name: 'Delete Workout' }).click();
  await look('delete workout');

  await open(page, `/fitness/workouts/${a.workout}/edit`);
  await menu('Set 1 options', 'set menu');
  await page.keyboard.press('Escape');
  await menu(/^Barbell Bench Press.* options$/, 'exercise menu');
  await page.getByRole('menuitem', { name: 'Swap' }).click();
  await expect(sheet.getByTestId('exercise-option').first()).toBeVisible();
  await look('exercise picker');
  await page.keyboard.press('Escape');
  await page.getByLabel('Set 1 weight').first().fill('x');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await look('a value in red');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await look('discard changes');
  await page.getByRole('button', { name: 'Discard' }).click();
  await open(page, '/fitness/measures');
  await page.getByRole('button', { name: 'Add Entry' }).click();
  await expect(sheet).toBeVisible();
  await look('add entry');
  await open(page, '/fitness/exercises');
  await page.getByRole('button', { name: 'New Exercise' }).click();
  await expect(sheet).toBeVisible();
  await look('new exercise');
}

/** An account with something on every page, in the units with the longest numbers. */
async function fullAccount(request: APIRequestContext) {
  const account = await newAccount(request, { mass: 'lb', energy: 'kj' });
  const shared = await request.post('/macro/v1/library', {
    headers: account.headers,
    data: { recipe_id: account.recipes[0]!.id },
  });
  expect(shared.ok()).toBe(true);
  return account;
}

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
  // Axe skips a short value beside a row's separator line, so measure without the lines. It also
  // doesn't know an open sheet is above the page, so it would take what's behind for covering it.
  await page.evaluate(() => {
    const plain = new CSSStyleSheet();
    plain.replaceSync(`
      .list > *::before { content: none !important; }
      body:has(dialog[open]) :not(dialog[open], dialog[open] *, :has(dialog[open])) {
        visibility: hidden !important;
      }`);
    document.adoptedStyleSheets = [plain];
  });
  const { violations, incomplete } = await new AxeBuilder({ page }).analyze();
  const bad = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${what}: ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  expect(bad).toEqual([]);
  // A gradient behind text makes axe skip it: contrast in rows must really be measured.
  const menuOpen = await page.getByRole('menu').isVisible();
  const skipped = incomplete
    .filter((v) => v.id === 'color-contrast')
    .flatMap((v) => v.nodes.map((n) => `${n.target.join(' ')}: ${n.any.map((c) => c.message).join(' ')}`))
    .filter((t) => t.includes('list'))
    // What an open menu covers was measured on the page itself.
    .filter((t) => !menuOpen || /\.menu(?!-)/.test(t));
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
    await open(page, '/macro/settings/devices');
    await page
      .getByRole('button', { name: /^Sign Out / })
      .first()
      .click();
    await check(page, 'question');
  });

  test(`nutrition is accessible in ${colorScheme}`, async ({ page, request }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await signInAs(page, (await fullAccount(request)).email);
    for (const path of NUTRITION) {
      await open(page, path);
      await check(page, path);
    }
    await eachSheet(page, (what) => check(page, what));
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`fitness is accessible in ${colorScheme}`, async ({ page, request }) => {
    test.slow();
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const a = await fitnessAccount(request);
    await signInAs(page, a.email);
    for (const path of fitnessPages(a)) {
      await open(page, path);
      await check(page, path);
    }
    await eachFitnessSheet(page, a, (what) => check(page, what));
  });
}

/** Nothing scrolls sideways, and no label or number is cut or runs into the next. */
async function fits(page: Page, what: string) {
  const over = await page.evaluate(() => {
    const cut = [
      ...document.querySelectorAll<HTMLElement>(
        '.sections a span, .app-button, .list-row.field label, h1, input.cell, .set-number, .macros .value, .week-row span:not(.visually-hidden)',
      ),
    ]
      .filter(
        (e) =>
          e.offsetParent &&
          // Not the ones kept for screen readers only.
          e.clientWidth > 1 &&
          e.scrollWidth > e.clientWidth + 1 &&
          getComputedStyle(e).display !== 'inline',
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
    // What sticks out, to find it by.
    const wide =
      sideways > 0
        ? [...document.querySelectorAll('main *')]
            .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5)
            .map((e) => `${e.tagName}.${e.className} ${e.textContent?.slice(0, 30)}`)
        : [];
    return { sideways, wide, cut, outside };
  });
  expect(over, what).toEqual({ sideways: 0, wide: [], cut: [], outside: [] });
}

const doubleText = (page: Page) =>
  page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.style.fontSize = '200%';
    });
  });

test('200% text on a small screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await doubleText(page);
  await page.goto('/macro/settings');
  await expect(page.getByLabel('Email')).toBeVisible();
  await fits(page, 'sign in');
  await signIn(page);
  for (const path of PAGES) {
    await open(page, path);
    await fits(page, path);
  }
});

test('nutrition with 200% text', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await doubleText(page);
  await signInAs(page, (await fullAccount(request)).email);
  for (const path of NUTRITION) {
    for (const width of [1440, 900, 320]) {
      await page.setViewportSize({ width, height: 640 });
      await open(page, path);
      await fits(page, `${path} at ${width}`);
    }
  }
  await eachSheet(page, (what) => fits(page, what));
});

test('fitness with 200% text', async ({ page, request }) => {
  test.slow();
  await page.setViewportSize({ width: 320, height: 640 });
  await doubleText(page);
  const a = await fitnessAccount(request);
  await signInAs(page, a.email);
  for (const path of fitnessPages(a)) {
    for (const width of [1440, 1200, 900, 320]) {
      await page.setViewportSize({ width, height: 640 });
      await open(page, path);
      await fits(page, `${path} at ${width}`);
    }
  }
  await eachFitnessSheet(page, a, (what) => fits(page, what));

  // Days are squares in the year's map, however narrow.
  await open(page, '/fitness/calendar');
  const day = await page.locator('.heatmap .cell').nth(30).boundingBox();
  expect(Math.abs(day!.width - day!.height)).toBeLessThan(1);
});

test('fitness fits at every width', async ({ page, request }) => {
  test.slow();
  const a = await fitnessAccount(request);
  await signInAs(page, a.email);
  for (const path of fitnessPages(a)) {
    await open(page, path);
    for (const width of [320, 390, 768, 900, 1100, 1200, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await fits(page, `${path} at ${width}`);
    }
  }
});

test('nutrition numbers fit at every width', async ({ page, request }) => {
  await signInAs(page, (await fullAccount(request)).email);
  await open(page, '/macro');
  for (const width of [320, 375, 390, 700, 768, 900, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await fits(page, `dashboard at ${width}`);
  }
});
