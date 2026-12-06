import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, locale: 'en-US', serviceWorkers: 'block' });

async function restoreWallet(page: Page) {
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
  await page.goto('/wallet/');
  await page.getByRole('button', { name: /Use (your own keys|a recovery phrase or key)/i }).click();
  await expect(page.getByRole('heading', { name: 'Use your own keys', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Restore a wallet/i }).click();
  const phrase = 'test test test test test test test test test test test junk'.split(' ');
  for (const [index, word] of phrase.entries()) {
    await page.getByRole('textbox', { name: `Word ${index + 1}`, exact: true }).fill(word);
  }
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('group', { name: /^Create a PIN\./ }).pressSequentially('593827');
  await page.getByRole('group', { name: /^Confirm your PIN\./ }).pressSequentially('593827');
  const openWallet = page.getByRole('button', { name: 'Open wallet', exact: true });
  const skipPasskey = page.getByRole('button', { name: /Not now|Skip/i });
  await expect(openWallet.or(skipPasskey)).toBeVisible();
  if (await skipPasskey.isVisible()) await skipPasskey.click();
  await openWallet.click();
  await page.getByRole('button', { name: "Close What's New", exact: true }).click();
  await expect(page.getByRole('dialog', { name: "What's New", exact: true })).toBeHidden();
  await expect(page.locator('[data-shell-account]:visible')).toBeVisible();
}

test('the first remove confirmation explains recovery and Cancel keeps Account 2', async ({
  page,
}) => {
  await restoreWallet(page);
  await page.locator('[data-shell-account]:visible').click();
  await page.getByRole('button', { name: 'Add account', exact: true }).click();
  await page.getByRole('button', { name: 'New account from Account 1', exact: true }).click();

  const accounts = page.locator('[data-accounts-sheet]:visible');
  await expect(page).not.toHaveURL(/[?&]page=add(?:&|$)/);
  await expect(async () => {
    const edit = page.getByRole('button', { name: 'Edit account: Account 2', exact: true });
    if (!(await edit.isVisible())) {
      await expect(page.locator('[data-shell-sheet="accounts"]')).toHaveCount(0);
      await page.locator('[data-shell-account]:visible').click();
    }
    // Derivation can finish by dismissing the outgoing sheet; reopen it if it closes during the tap.
    await edit.click({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Remove account', exact: true }).click();

  const confirmation = page.getByRole('dialog', { name: 'Remove account?', exact: true });
  await expect(confirmation).toBeVisible();
  await expect(confirmation.getByText(/can be re-added from your recovery phrase/i)).toBeVisible();
  await expect(confirmation.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
  await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirmation).toBeHidden();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(accounts.locator('[data-sort-id]').filter({ hasText: 'Account 2' })).toBeVisible();
});
