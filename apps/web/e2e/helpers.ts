import type { Page } from '@playwright/test';

/** Settings, from the profile menu at the top right. */
export async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
}
