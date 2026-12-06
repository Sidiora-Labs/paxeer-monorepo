import { expect, test, type Page } from '@playwright/test';
import { signIn, walletAddress } from './wallet';

const PHRASE = 'test test test test test test test test test test test junk';
const PIN = '246810';
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

test.use({
  viewport: { width: 390, height: 844 },
  permissions: ['clipboard-read', 'clipboard-write'],
  actionTimeout: 10_000,
});

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname.startsWith('/wallet/api/')
    ) {
      await route.abort();
    } else {
      await route.continue();
    }
  });
});

async function enterPin(page: Page) {
  const field = page.locator('[data-part="pin-field"]');
  await expect(field).toBeVisible();
  for (const digit of PIN) await field.press(digit);
}

async function restorePhrase(page: Page) {
  await page.addLocatorHandler(
    page.getByRole('button', { name: "Close What's New", exact: true }),
    async (close) => close.click()
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Use a recovery phrase or key', exact: true }).click();
  await page.getByRole('button', { name: /Restore a wallet/ }).click();
  for (const [index, word] of PHRASE.split(' ').entries()) {
    await page.locator('[data-word-field]').nth(index).fill(word);
  }
  await page.locator('[data-setup-main]').click();
  await enterPin(page);
  await expect(page.locator('[data-view="set-pin"]')).toHaveAttribute('data-step', 'confirm');
  await enterPin(page);
  const openWallet = page.getByRole('button', { name: 'Open wallet', exact: true });
  const skipPasskey = page.getByRole('button', { name: 'Not now', exact: true });
  await expect(openWallet.or(skipPasskey)).toBeVisible();
  if (await skipPasskey.isVisible()) await skipPasskey.click();
  await openWallet.click();
  await expect(page.locator('[data-shell-account]')).toBeVisible();
}

async function signInCustodial(page: Page) {
  try {
    await signIn(page);
  } catch (error) {
    // Code entry may submit before the shared helper clicks Verify code.
    const protection = page.getByRole('heading', {
      name: 'Protect this device with a PIN',
      exact: true,
    });
    if (
      !(error instanceof Error) ||
      error.name !== 'TimeoutError' ||
      !(await protection.isVisible())
    ) {
      throw error;
    }
    await page.getByRole('button', { name: 'Not now', exact: true }).click();
    await expect(page.locator('[data-shell-account]')).toBeVisible();
  }
}

test('recovery-phrase account exports its private key after a fresh PIN', async ({ page }) => {
  await restorePhrase(page);
  await page.locator('[data-shell-account]').click();
  await page.getByRole('button', { name: 'Edit account: Account 1', exact: true }).click();
  await page.getByRole('button', { name: 'Show private key', exact: true }).click();
  const secret = page.locator('[data-account-secret]');
  await expect(secret.getByText(KEY, { exact: true })).toHaveCount(0);
  await secret.getByRole('button', { name: 'Reveal', exact: true }).click();
  await enterPin(page);
  await expect(secret.getByText(KEY, { exact: true })).toBeVisible();
  const warning = secret.locator('[data-tone="error"]');
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('Anyone with this key controls this account and its funds.');
  await expect(warning).toHaveClass(/bg-pax-danger-container/);
  await secret.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(secret.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(KEY);
});

test('custodial identity panel opens the account address on the explorer', async ({ page }) => {
  await page.addInitScript(() => {
    const recorded = window as Window & { __opened?: string[] };
    recorded.__opened = [];
    window.open = (url) => {
      recorded.__opened!.push(String(url));
      return null;
    };
  });
  await signInCustodial(page);
  await page.locator('[data-shell-account]').click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('[data-settings-row="account"] button').click();
  const identity = page.locator('[data-account-details]');
  await expect(identity.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  const explorer = identity.getByRole('button', { name: 'View on explorer', exact: true });
  await expect(explorer).toBeVisible();
  await explorer.click();
  const opened = await page.evaluate(() => (window as Window & { __opened?: string[] }).__opened);
  expect(opened).toHaveLength(1);
  expect(opened![0].toLowerCase()).toMatch(
    new RegExp(`/address/${walletAddress().toLowerCase()}$`)
  );
});
