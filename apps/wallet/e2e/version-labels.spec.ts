import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { bottomTab, EMAIL_CODE, openSignIn, requestCode } from './wallet';

test.use({ viewport: { width: 390, height: 844 } });

async function signIn(page: Page) {
  await openSignIn(page);
  await requestCode(page);
  // Completing the code submits it automatically and opens device protection.
  await page.getByLabel('Email code').fill(EMAIL_CODE);
  await expect(page.getByRole('heading', { name: 'Protect this device with a PIN' })).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
}

async function expectNoObsoleteLabels(page: Page) {
  await expect(page.locator('body')).not.toContainText('Paxport v1.0.0');
  await expect(page.locator('body')).not.toContainText('Version 1.2.0');
}

test('About, What\'s New and privacy share the wallet package version', async ({ page }) => {
  const { version } = JSON.parse(await readFile(join(__dirname, '../package.json'), 'utf8'));
  await signIn(page);
  const announcement = page.getByRole('dialog', { name: "What's New", exact: true });
  await expect(announcement).toBeVisible();
  await expect(announcement.getByText(`Version ${version}`, { exact: true })).toBeVisible();
  await expectNoObsoleteLabels(page);
  await announcement.getByRole('button', { name: "Close What's New" }).click();
  await expect(announcement).toBeHidden();

  await page.getByRole('button', { name: /^Accounts,/ }).click();
  await bottomTab(page, 'Settings').click();
  await page.getByRole('button', { name: /About/ }).click();
  await expect(page.getByText(`Paxeer Wallet v${version}`, { exact: true })).toBeVisible();
  await expectNoObsoleteLabels(page);

  await page.goto('privacy/');
  await expect(page.getByText(`Paxeer Wallet v${version} \u2014 Paxeer Network`, { exact: true })).toBeVisible();
  await expectNoObsoleteLabels(page);
});
