import { expect, test, type Page } from '@playwright/test';

const PHRASE = 'test test test test test test test test test test test junk';
const PIN = '593827';

async function restoreWallet(page: Page): Promise<void> {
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
  await page.goto('./');
  await page.getByRole('button', { name: 'Use a recovery phrase or key', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Use your own keys', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Restore a wallet/ }).click();
  const fields = page.locator('[data-word-field]');
  await expect(fields).toHaveCount(12);
  for (const [index, word] of PHRASE.split(' ').entries()) {
    await fields.nth(index).fill(word);
  }
  await page.locator('[data-setup-main]').click();
  const pin = page.locator('[data-view="set-pin"] [data-part="pin-field"]');
  await expect(pin).toBeVisible();
  await pin.pressSequentially(PIN);
  await expect(page.locator('[data-view="set-pin"]')).toHaveAttribute('data-step', 'confirm');
  await pin.pressSequentially(PIN);
  await expect(page.locator('[data-view="setup-done"], [data-view="setup-passkey"]')).toBeVisible();
  if (await page.locator('[data-view="setup-passkey"]').isVisible()) {
    await page.getByRole('button', { name: /Not now/ }).click();
  }
  await page.getByRole('button', { name: 'Open wallet', exact: true }).click();
  const whatsNew = page.getByRole('dialog', { name: "What's New", exact: true });
  await expect(whatsNew).toBeVisible();
  await whatsNew.getByRole('button', { name: "Close What's New", exact: true }).click();
  await expect(whatsNew).not.toBeVisible();
  await expect(page.locator('[data-shell-account]')).toContainText('Account 1');
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

test('one tap adds Account 2, leaves Accounts open and keeps Account 1 active', async ({
  page,
}) => {
  await restoreWallet(page);
  await page.locator('[data-shell-account]').click();
  const accounts = page.locator('[data-accounts-sheet]');
  await expect(accounts).toBeVisible();
  await accounts.getByRole('button', { name: 'New account', exact: true }).click();
  const added = accounts.locator('[data-account-row]').filter({ hasText: 'Account 2' });
  await expect(added).toBeVisible();
  await expect(added).toContainText('0x7099\u202679C8');
  await expect(accounts).toBeVisible();
  await page.locator('[data-shell-close]').click();
  await expect(accounts).toHaveCount(0);
  await expect(page.locator('[data-shell-account]')).toContainText('Account 1');
});
