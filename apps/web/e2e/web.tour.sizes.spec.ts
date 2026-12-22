import { expect, test } from '@playwright/test';
import { daysAgo, newAccount, password, signInAs } from './account';
import { fitnessAccount } from './fitness-account';

/** The rebuilt pages at phone, tablet and computer widths, for looking at: `SCREENSHOTS=1 make e2e`. */
test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1');

for (const [name, options] of [
  ['light', { colorScheme: 'light' }],
  ['dark', { colorScheme: 'dark' }],
  ['contrast', { colorScheme: 'light', contrast: 'more' }],
] as const) {
  test(`sizes (${name})`, async ({ page, request }, info) => {
    test.skip(info.project.name !== 'desktop');
    const { email } = await newAccount(request, { recipes: 3 });
    await page.emulateMedia(options);
    const shots = async (what: string) => {
      for (const width of [390, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.screenshot({ path: `test-results/screens/sizes/${what}-${width}-${name}.png` });
      }
    };
    await page.goto('/fitness/settings');
    await expect(page.getByLabel('Email')).toBeVisible();
    await shots('sign-in');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByLabel('Body Size')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await shots('fitness-settings');
    await page.goto('/macro/settings/tokens');
    await expect(page.getByLabel('Token name')).toBeVisible();
    await shots('tokens');
    for (const [path, what] of [
      ['/macro', 'dashboard'],
      ['/macro/diary', 'diary'],
      ['/macro/recipes', 'recipes'],
      ['/macro/weight', 'weight'],
    ] as const) {
      await page.goto(path);
      await expect(page.locator('main .list').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await shots(what);
    }
    await page.goto('/macro/diary');
    await page.getByRole('button', { name: 'Log Food' }).click();
    await page.getByRole('dialog').getByPlaceholder('Search foods').fill('banana raw');
    await expect(page.getByTestId('food-result').first()).toBeVisible();
    await shots('log-food');
    await page.getByTestId('food-result').first().click();
    await shots('amount');
    await page.goto('/macro');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const checkIn = page.getByRole('button', { name: 'Check In' });
    if (await checkIn.isVisible()) {
      await checkIn.click();
      await expect(page.getByText('Days Logged')).toBeVisible();
      await shots('check-in');
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: 'Account', exact: true }).click();
    await shots('profile-menu');
  });

  test(`fitness sizes (${name})`, async ({ page, request }, info) => {
    test.skip(info.project.name !== 'desktop');
    test.slow();
    const a = await fitnessAccount(request);
    await page.emulateMedia(options);
    await signInAs(page, a.email);
    const shots = async (what: string) => {
      for (const width of [390, 768, 1200, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForLoadState('networkidle');
        await page.screenshot({ path: `test-results/screens/sizes/${what}-${width}-${name}.png` });
      }
    };
    for (const [path, what] of [
      ['/fitness', 'f-workout'],
      ['/fitness/schedule', 'f-schedule'],
      ['/fitness/workouts', 'f-history'],
      [`/fitness/workouts/${a.workout}`, 'f-detail'],
      [`/fitness/workouts/${a.workout}/edit`, 'f-edit'],
      ['/fitness/calendar', 'f-calendar'],
      [`/fitness/routines/${a.routines[0]}`, 'f-routine'],
      ['/fitness/gyms', 'f-gyms'],
      [`/fitness/gyms/${a.gym}`, 'f-gym'],
      ['/fitness/progress', 'f-progress'],
      ['/fitness/muscles', 'f-muscles'],
      ['/fitness/statistics', 'f-statistics'],
      ['/fitness/measures', 'f-measures'],
      ['/fitness/reports', 'f-reports'],
      [`/fitness/reports/year/${daysAgo(0).slice(0, 4)}-01-01`, 'f-report'],
      ['/fitness/exercises', 'f-exercises'],
      [`/fitness/exercises/${a.bench}`, 'f-exercise'],
      ['/fitness/import', 'f-import'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('main .spinner')).toHaveCount(0);
      await shots(what);
    }
    await page.goto(`/fitness/workouts/${a.workout}/edit`);
    await page.getByRole('button', { name: 'Set 1 options' }).first().click();
    await shots('f-set-menu');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add Exercise' }).click();
    await shots('f-picker');
  });
}
