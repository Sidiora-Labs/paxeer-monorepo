import { expect, test, type Page } from '@playwright/test';
import { bottomTab, signIn, walletAddress } from './wallet';

type ExplorerWindow = Window & { __opened: string[] };

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const recorded = window as unknown as ExplorerWindow;
    recorded.__opened = [];
    window.open = (url) => {
      recorded.__opened.push(String(url));
      return null;
    };
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    // Account navigation needs only the local identity, wallet and RPC services.
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.pathname.includes('/api/')
    ) {
      await route.abort();
      return;
    }
    await route.continue();
  });
});

async function restoreWallet(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: /Use a recovery phrase or key/ }).click();
  await page.getByRole('button', { name: /Restore a wallet/ }).click();
  const words = 'test test test test test test test test test test test junk'.split(' ');
  for (const [index, word] of words.entries()) {
    await page.getByLabel(`Word ${index + 1}`, { exact: true }).fill(word);
  }
  await page.locator('[data-setup-main]').click();
  await expect(page.getByRole('heading', { name: 'Create a PIN', exact: true })).toBeVisible();
  await page.getByRole('group', { name: /^Create a PIN\./ }).pressSequentially('246810');
  await expect(page.getByRole('heading', { name: 'Confirm your PIN', exact: true })).toBeVisible();
  await page.getByRole('group', { name: /^Confirm your PIN\./ }).pressSequentially('246810');
  await expect(
    page.locator('[data-setup-step="done"], [data-setup-step="passkey"]')
  ).toBeVisible();
  if (await page.locator('[data-setup-step="passkey"]').isVisible()) {
    await page.getByRole('button', { name: 'Not now', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Open wallet', exact: true }).click();
  await finishWelcome(page);
}

async function finishWelcome(page: Page): Promise<void> {
  await expect(page.getByRole('dialog', { name: "What's New" })).toBeVisible();
  await page.getByRole('button', { name: "Close What's New", exact: true }).click();
  await expect(page.getByRole('button', { name: /^Accounts,/ })).toBeVisible();
}

async function openSecurityExplorer(page: Page, address: string): Promise<void> {
  if (!(await bottomTab(page, 'Settings').isVisible())) {
    await page.getByRole('button', { name: /^Accounts,/ }).click();
  }
  await bottomTab(page, 'Settings').click();
  await page.getByRole('button', { name: /Security and privacy/ }).click();
  const explorer = page.getByRole('button', { name: 'View on explorer', exact: true });
  await expect(explorer).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as ExplorerWindow).__opened)).toEqual([]);
  await explorer.click();
  const opened = await page.evaluate(() => (window as unknown as ExplorerWindow).__opened);
  expect(opened).toHaveLength(1);
  expect(new URL(opened[0]).pathname.toLowerCase()).toMatch(
    new RegExp(`/address/${address.toLowerCase()}$`)
  );
}

test('custodial Security opens the active account on the explorer', async ({ page }) => {
  await signIn(page);
  await openSecurityExplorer(page, walletAddress());
});

test('self-custody Security opens the restored account on the explorer', async ({ page }) => {
  await restoreWallet(page);
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  const shownAddress = page.locator('[data-receive-address] [title]');
  await expect(shownAddress).toBeVisible();
  const address = await shownAddress.getAttribute('title');
  expect(address?.toLowerCase()).toBe('0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266');
  await page.goBack();
  await openSecurityExplorer(page, address!);
});
