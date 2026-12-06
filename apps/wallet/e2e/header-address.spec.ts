import { errors, expect, test, type Page } from '@playwright/test';
import { signIn, walletAddress } from './wallet';

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort();
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/wallet/api/')) {
      return route.fulfill({ status: 503, json: { error: 'unavailable' } });
    }
    return route.continue();
  });
});

async function restoreWallet(page: Page) {
  await page.goto('./');
  await page.getByRole('button', { name: 'Use a recovery phrase or key', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Use your own keys' })).toBeVisible();
  await page.getByRole('button', { name: /Restore a wallet/ }).click();
  await expect(page.getByRole('heading', { name: 'Restore your wallet' })).toBeVisible();
  const words = 'test test test test test test test test test test test junk'.split(' ');
  for (const [index, word] of words.entries()) {
    await page.getByRole('textbox', { name: `Word ${index + 1}`, exact: true }).fill(word);
  }
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  for (const name of ['Create a PIN', 'Confirm your PIN']) {
    const field = page.getByRole('group', { name: new RegExp(`^${name}\\.`) });
    await expect(field).toBeVisible();
    await field.pressSequentially('847295');
  }
  const notNow = page.getByRole('button', { name: 'Not now', exact: true });
  const openWallet = page.getByRole('button', { name: 'Open wallet', exact: true });
  await expect(notNow.or(openWallet)).toBeVisible();
  if (await notNow.isVisible()) await notNow.click();
  await openWallet.click();
  await expect(page.getByRole('button', { name: 'Wallet', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  );
}

test('the restored account header shows its name and address', async ({ page }) => {
  await restoreWallet(page);
  const account = page.locator('[data-shell-header="root-account"] [data-shell-account]');
  await expect(account).toContainText('Account 1');
  await expect(account).toContainText(/0xf39F.2266/i);
  await expect(account).toHaveAccessibleName(/Account 1.*0xf39F.2266/i);
});

test('the signed-in account header shows the custodial address', async ({ page }) => {
  page.setDefaultTimeout(10_000);
  try {
    await signIn(page);
  } catch (error) {
    // A complete email code submits automatically, before the Verify click can finish.
    if (!(error instanceof errors.TimeoutError)) throw error;
    await expect(
      page.getByRole('heading', { name: 'Protect this device with a PIN', exact: true })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Not now', exact: true }).click();
  }
  await expect(page.getByRole('button', { name: 'Wallet', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  );
  const address = walletAddress();
  const short = `${address.slice(0, 6)}\u2026${address.slice(-4)}`;
  const account = page.locator('[data-shell-header="root-account"] [data-shell-account]');
  await expect(account).toContainText(short);
  await expect(account).toHaveAccessibleName(new RegExp(short, 'i'));
});
