import { expect, test } from '@playwright/test';
import { openSettings } from './helpers';

/**
 * A visual tour for reviewing the design (light and dark, phone width):
 * `SCREENSHOTS=1 make e2e` writes them to test-results/screens/. Runs after
 * web.spec.ts has seeded the account.
 */
test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1');

for (const scheme of ['light', 'dark'] as const) {
  test(`screens (${scheme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone');
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await page.getByLabel('Email').fill(process.env.E2E_EMAIL!);
    await page.getByLabel('Password').fill(process.env.E2E_PASSWORD!);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Sections' });
    const shot = (name: string) =>
      page.screenshot({ path: `test-results/screens/${scheme}-${name}.png`, fullPage: true });
    await shot('dashboard');
    await nav.getByRole('link', { name: 'Diary' }).click();
    await page.getByRole('button', { name: 'Log food' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Quick add' }).click();
    await page.getByRole('dialog').getByLabel('Calories (kcal)').fill('420');
    await page.getByRole('dialog').getByRole('button', { name: 'Log', exact: true }).click();
    await page.getByRole('button', { name: 'Log food' }).click();
    await page.getByRole('dialog').getByPlaceholder('Search foods').fill('oats');
    await expect(page.getByTestId('food-result').first()).toBeVisible();
    await shot('log-food');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await shot('diary');
    await nav.getByRole('link', { name: 'Weight' }).click();
    await expect(page.getByText('Last 60 days')).toBeVisible();
    await shot('weight');
    await openSettings(page);
    await shot('settings');
    // Fitness (fitness.spec.ts has logged and imported workouts by now).
    await page.getByRole('link', { name: 'Open Fitness' }).click();
    await expect(page.getByTestId('profile-header')).toBeVisible();
    await shot('fitness-home');
    // In-app navigation: the Fitness tab, then a section (detail pages have only a back link).
    const section = async (name: string) => {
      await nav.getByRole('link', { name: 'Workout' }).click();
      await page
        .getByRole('navigation', { name: 'Fitness' })
        .getByRole('link', { name, exact: true })
        .click();
    };
    await section('Workouts');
    await expect(page.getByTestId('workout-card').first()).toBeVisible();
    await shot('fitness-workouts');
    await page.getByTestId('workout-card').first().click();
    await expect(page.getByTestId('set-row').first()).toBeVisible();
    await shot('fitness-workout');
    await page.getByRole('link', { name: 'Edit' }).click();
    await expect(page.getByTestId('editor-exercise').first()).toBeVisible();
    await shot('fitness-edit-workout');
    await section('Routines');
    await expect(page.getByTestId('routine').first()).toBeVisible();
    await shot('fitness-routines');
    await page.getByTestId('routine').first().click();
    await expect(page.getByTestId('routine-exercise').first()).toBeVisible();
    await shot('fitness-routine');
    await section('Exercises');
    await expect(page.getByTestId('exercise-row').first()).toBeVisible();
    await shot('fitness-exercises');
    await page.getByPlaceholder('Search exercises').fill('E2E Press');
    await page.getByTestId('exercise-row').first().click();
    await expect(page.getByTestId('history-session').first()).toBeVisible();
    await shot('fitness-exercise');
    await section('Progress');
    await expect(page.getByTestId('streak')).toBeVisible();
    await shot('fitness-progress');
    await section('Measures');
    await shot('fitness-measures');
    await openSettings(page);
    await shot('fitness-settings');
    await page.getByRole('link', { name: /Import and Export/ }).click();
    await shot('fitness-import');
  });
}
