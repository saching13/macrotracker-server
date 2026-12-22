import { expect, test } from '@playwright/test';
import { newAccount, password } from './account';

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
}
