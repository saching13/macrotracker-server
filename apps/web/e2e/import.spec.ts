import { expect, type Page, test } from '@playwright/test';
import { newAccount, signInAs } from './account';

/** Import: a file that can't be used, a reload while reviewing, and choices that would be lost. The whole way is in fitness.spec.ts. */

const HEVY = '../../fixtures/fitness/import/hevy.csv';
const preview = (page: Page) => page.getByRole('button', { name: 'Preview Import' });
const status = (page: Page) => page.getByTestId('import-status');

test('a file that can’t be used is said, and another one can be chosen', async ({ page, request }) => {
  const a = await newAccount(request);
  await signInAs(page, a.email);
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness/import');
  await expect(preview(page)).toBeDisabled();
  const file = page.getByLabel('CSV File');
  await file.setInputFiles({ name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.from(' \n') });
  await preview(page).click();
  await expect(page.getByRole('alert')).toHaveText('That file is empty.');
  await file.setInputFiles({
    name: 'cat.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('name,color\nTom,gray\n'),
  });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await preview(page).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await file.setInputFiles(HEVY);
  await preview(page).click();
  await expect(status(page)).toContainText('Ready to Review');
});

test('another app’s file isn’t kept, and leaving while it’s read stays left', async ({ page, request }) => {
  const a = await newAccount(request);
  await signInAs(page, a.email);
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness/import');
  await page.getByLabel('CSV File').setInputFiles(HEVY);
  await expect(preview(page)).toBeEnabled();
  await page.getByLabel('From').selectOption('strong');
  await expect(preview(page)).toBeDisabled();

  await page.getByLabel('From').selectOption('hevy-csv');
  await page.getByLabel('CSV File').setInputFiles(HEVY);
  let answer = () => {};
  const held = new Promise<void>((go) => (answer = go));
  await page.route('**/fitness/v1/import/hevy-csv', async (r) => {
    await held;
    await r.continue();
  });
  await preview(page).click();
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'History' }).click();
  await expect(page).toHaveURL(/\/fitness\/workouts$/);
  const answered = page.waitForResponse('**/fitness/v1/import/hevy-csv');
  answer();
  await (await answered).finished();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/fitness\/workouts$/);
});

test('from the keyboard: Enter starts it, and the focus follows each step', async ({ page, request }) => {
  const a = await newAccount(request);
  await signInAs(page, a.email);
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness/import');
  const title = page.getByRole('heading', { level: 1 });
  await page.getByLabel('CSV File').setInputFiles(HEVY);
  await page.getByLabel('Time Zone').press('Enter');
  await expect(status(page)).toContainText('Ready to Review');
  await expect(title).toBeFocused();
  await page.getByRole('button', { name: 'Import', exact: true }).press('Enter');
  await expect(status(page)).toContainText('Imported', { timeout: 20_000 });
  await expect(title).toBeFocused();
});

test('a reload keeps the import; Cancel asks once something was matched by hand', async ({
  page,
  request,
}) => {
  const a = await newAccount(request);
  await signInAs(page, a.email);
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness/import');
  await page.getByLabel('CSV File').setInputFiles(HEVY);
  await preview(page).click();
  await expect(status(page)).toContainText('Ready to Review');
  await page.reload();
  await expect(status(page)).toContainText('Ready to Review');

  const row = page.getByTestId('import-exercise').first();
  await row.click();
  const sheet = page.getByRole('dialog');
  await sheet.getByTestId('exercise-option').first().click();
  await expect(row).toContainText('your match');
  await expect(row).toBeFocused();
  const question = page.getByRole('alertdialog', { name: 'Discard Changes?' });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'History' }).click();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toContainText('your match');
  await page.getByRole('button', { name: 'Cancel Import' }).click();
  await question.getByRole('button', { name: 'Discard' }).click();
  await expect(preview(page)).toBeVisible();
});

test('an import that is gone says so and starts over', async ({ page, request }) => {
  const a = await newAccount(request);
  await signInAs(page, a.email);
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness/import?job=00000000-0000-4000-8000-000000000000');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Start Over' }).click();
  await expect(preview(page)).toBeVisible();
});

test('everything can be downloaded', async ({ page, request }) => {
  const a = await newAccount(request);
  await signInAs(page, a.email);
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness/import');
  for (const [name, file] of [
    ['Everything (JSON)', /\.json$/],
    ['Workouts (CSV)', /\.csv$/],
    ['Measurements and Weight (CSV)', /\.csv$/],
  ] as const) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name }).click();
    expect((await download).suggestedFilename()).toMatch(file);
  }
  await page.route('**/fitness/v1/export**', (route) => route.fulfill({ status: 500, body: '' }));
  await page.getByRole('button', { name: 'Workouts (CSV)' }).click();
  await expect(page.getByRole('alert')).toContainText('Export failed');
});
