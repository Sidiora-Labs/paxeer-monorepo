import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, storageState: { cookies: [], origins: [] } });

test('imports a private key with its optional account name', async ({ page }) => {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      await route.abort();
    } else if (url.pathname.includes('/api/')) {
      await route.fulfill({ json: {} });
    } else {
      await route.continue();
    }
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Use a recovery phrase or key/ }).click();
  await page.getByRole('button', { name: /Import a private key/ }).click();
  const name = page.getByLabel('Account name (optional)', { exact: true });
  await expect(name).toBeVisible();
  await name.fill('Trading');
  await page
    .getByLabel('Private key', { exact: true })
    .fill('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
  await page.getByRole('button', { name: 'Import', exact: true }).click();

  // Consecutive PINs are refused; choose a valid PIN to finish importing the account.
  const pin = page.locator('[data-view="set-pin"] [data-part="pin-field"]');
  await pin.pressSequentially('123456');
  await expect(page.locator('[data-view="set-pin"]')).toHaveAttribute('data-step', 'enter');
  await expect(pin).toHaveAttribute('aria-invalid', 'true');
  await pin.pressSequentially('593827');
  await expect(page.locator('[data-view="set-pin"]')).toHaveAttribute('data-step', 'confirm');
  await pin.pressSequentially('593827');
  await expect(page.locator('[data-wallet-setup]')).toHaveAttribute(
    'data-setup-step',
    /passkey|done/
  );
  if (await page.locator('[data-setup-step="passkey"]').count()) {
    await page.getByRole('button', { name: /Not now|Skip/ }).click();
  }
  await expect(page.locator('[data-view="setup-done"]')).toContainText('Trading');
  await page.getByRole('button', { name: 'Open wallet', exact: true }).click();
  await page.getByRole('button', { name: "Close What's New", exact: true }).click();
  await page.locator('[data-shell-account]').click();
  const accounts = page.locator('[data-accounts-sheet]');
  await expect(accounts).toBeVisible();
  await expect(
    accounts.locator('[data-account-row]').getByText('Trading', { exact: true })
  ).toBeVisible();
  await expect(accounts.locator('[data-account-row] [title]')).toHaveAttribute('title', 'Trading');
  await expect(accounts.getByText(/^Imported key \d+$/)).toHaveCount(0);
});
