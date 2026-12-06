import { expect, test, type Page } from '@playwright/test';
import { bottomTab, signIn } from './wallet';

const RECIPIENT = '0x00000000000000000000000000000000000000b1';

async function localReads(page: Page, balancesAvailable = () => false) {
  // A failed portfolio read leaves the native row usable while sendable tokens are still loading.
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      await route.abort();
    } else if (balancesAvailable() && /\/api\/v2\/addresses\//.test(url.pathname)) {
      const headers = { 'x-wallet-chain-id': '125', 'x-wallet-cache-mode': 'cached' };
      if (url.pathname.endsWith('/token-balances')) {
        await route.fulfill({ headers, json: [] });
      } else if (url.pathname.endsWith('/counters')) {
        await route.fulfill({ headers, json: { transactions_count: '0', token_transfers_count: '0' } });
      } else if (/\/addresses\/0x[\da-f]+$/i.test(url.pathname)) {
        await route.fulfill({ headers, json: { coin_balance: '10000000000000000000', exchange_rate: '1' } });
      } else {
        await route.fulfill({ headers, json: { items: [], next_page_params: null } });
      }
    } else if (url.pathname.includes('/api/')) {
      await route.fulfill({ status: 503, json: { error: 'Balances unavailable' } });
    } else {
      await route.continue();
    }
  });
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

async function enterWallet(page: Page) {
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(60_000);
  await signIn(page);
  await expect(bottomTab(page, 'Wallet')).toBeVisible();
}

test('Send from a contact keeps the recipient when balances are unavailable', async ({ page }) => {
  await localReads(page);
  await enterWallet(page);
  await bottomTab(page, 'Settings').click();
  await page.getByRole('button', { name: 'Contacts', exact: true }).click();
  await page.locator('[data-view="contacts"] [data-contacts-add]').click();
  await page.locator('#contact-name').fill('Wallet B');
  await page.locator('#contact-address').fill(RECIPIENT);
  await page.locator('[data-contact-save]').click();
  await page.locator('[data-contact-row]').filter({ hasText: 'Wallet B' }).locator('[data-contact-send]').click();

  const tokenStep = page.locator('[data-send-step="token"]');
  await expect(tokenStep).toBeVisible();
  await expect(tokenStep.getByText('Sending to Wallet B', { exact: true })).toBeVisible();
  await expect(tokenStep.getByText('Balances could not be loaded', { exact: true })).toBeVisible();
  await tokenStep.getByRole('radio', { name: /Paxeer/ }).click();

  const next = page.locator('[data-send-step="recipient"]:visible, [data-send-step="amount"]:visible');
  await expect(next).toHaveCount(1);
  const input = next.locator('#send-recipient');
  if (await input.count()) {
    await expect(input).toHaveValue(RECIPIENT);
  } else {
    await expect(next.getByRole('button', { name: 'Change recipient' })).toContainText('Wallet B (0x0000\u202600b1)');
    await next.getByRole('button', { name: 'Change recipient' }).click();
    await expect(page.locator('[data-send-step="recipient"]:visible #send-recipient')).toHaveValue(RECIPIENT);
  }
  await expect(page.locator('[data-send-step="recipient"]:visible')).toContainText('Sending to Wallet B');
});

test('Send from the Paxeer page opens recipient and Back keeps Paxeer selected', async ({ page }) => {
  let balancesAvailable = true;
  await localReads(page, () => balancesAvailable);
  await enterWallet(page);
  await page.locator('[data-token-id="pax"]').click();
  balancesAvailable = false;
  await page.reload();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(page.locator('[data-send-step="recipient"]')).toBeVisible();
  await expect(page.locator('[data-send-step="token"]')).not.toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const tokenStep = page.locator('[data-send-step="token"]');
  await expect(tokenStep).toBeVisible();
  await expect(tokenStep.getByRole('radio', { name: /Paxeer/ })).toHaveAttribute('aria-checked', 'true');
});
