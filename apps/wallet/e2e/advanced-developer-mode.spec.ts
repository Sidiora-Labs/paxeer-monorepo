import { expect, test } from '@playwright/test';
import { bottomTab, EMAIL_CODE, openSignIn, requestCode } from './wallet';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('Developer mode reveals advanced controls and persists after reload', async ({ page }) => {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      await route.abort();
    } else if (url.pathname.includes('/api/')) {
      await route.fulfill({ status: 503, json: { error: 'unavailable' } });
    } else {
      await route.continue();
    }
  });
  await openSignIn(page);
  await requestCode(page);
  await page.getByLabel('Email code').fill(EMAIL_CODE);
  await expect(page.getByRole('heading', { name: 'Protect this device with a PIN' })).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await page.getByRole('button', { name: "Close What's New", exact: true }).click();
  await page.getByRole('button', { name: /^Accounts,/ }).click();
  await expect(bottomTab(page, 'Settings')).toBeVisible();
  await bottomTab(page, 'Settings').click();
  await page.getByRole('button', { name: /Advanced/ }).click();

  const developerMode = page.getByRole('switch', { name: 'Developer mode', exact: true });
  const showHexData = page.getByRole('switch', { name: 'Show hex data', exact: true });
  const feeGroup = page.locator('[data-settings-row="fee"]');
  const nonce = page.locator('[data-settings-row="nonce"]');
  await expect(developerMode).toBeVisible();
  await expect(developerMode).not.toBeChecked();
  await expect(page.getByRole('radio', { name: 'Economy', exact: true })).toHaveCount(0);
  await expect(nonce).toHaveCount(0);
  await expect(showHexData).toHaveCount(0);

  await developerMode.check();
  for (const name of ['Auto', 'Economy', 'Priority', 'Custom']) {
    await expect(feeGroup.getByRole('radio', { name, exact: true })).toBeVisible();
  }
  await feeGroup.getByText('Custom', { exact: true }).click();
  await expect(feeGroup.getByRole('radio', { name: 'Custom', exact: true })).toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Max fee (Gwei)', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Priority fee (Gwei)', exact: true })).toBeVisible();
  await expect(nonce.getByRole('radio', { name: 'Manual', exact: true })).toBeVisible();
  await nonce.getByRole('radio', { name: 'Manual', exact: true }).click();
  await expect(nonce.getByRole('textbox', { name: 'Custom nonce', exact: true })).toBeVisible();
  await expect(showHexData).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: /Advanced/ }).click();
  await expect(developerMode).toBeChecked();
  for (const name of ['Auto', 'Economy', 'Priority', 'Custom']) {
    await expect(feeGroup.getByRole('radio', { name, exact: true })).toBeVisible();
  }
  await developerMode.uncheck();
  await expect(developerMode).not.toBeChecked();
  await expect(feeGroup).toHaveCount(0);
  await expect(nonce).toHaveCount(0);
  await expect(showHexData).toHaveCount(0);
});
