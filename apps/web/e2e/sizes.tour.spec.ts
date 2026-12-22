import { expect, test } from '@playwright/test';

/** The rebuilt pages at phone, tablet and computer widths, for looking at: `SCREENSHOTS=1 make e2e`. */
test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1');

for (const [name, options] of [
  ['light', { colorScheme: 'light' }],
  ['dark', { colorScheme: 'dark' }],
  ['contrast', { colorScheme: 'light', contrast: 'more' }],
] as const) {
  test(`sizes (${name})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop');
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
    await page.getByLabel('Email').fill(process.env.E2E_EMAIL!);
    await page.getByLabel('Password').fill(process.env.E2E_PASSWORD!);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByLabel('Body Size')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await shots('fitness-settings');
    await page.goto('/macro/settings/tokens');
    await expect(page.getByLabel('Token name')).toBeVisible();
    await shots('tokens');
    await page.goto('/macro');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Account', exact: true }).click();
    await shots('profile-menu');
  });
}
