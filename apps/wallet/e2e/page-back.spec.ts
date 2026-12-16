import { expect, test, type Page } from '@playwright/test';
import { EMAIL_CODE, enterCode, openSignIn, requestCode } from './wallet';

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

const PIN = '847295';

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

async function unlockWallet(page: Page) {
  const pin = page.getByRole('group', { name: /^Enter your PIN\./ });
  const navigation = page.getByRole('navigation', { name: 'Main', exact: true });
  await expect(pin.or(navigation)).toBeVisible();
  if (await pin.isVisible()) {
    await pin.pressSequentially(PIN);
  }
  await expect(navigation).toBeVisible();
}

test('Bridge returns to Wallet when opened there and to Discover on a direct load', async ({
  page,
}) => {
  page.setDefaultTimeout(10_000);
  await page.goto('./surfaces/bridge/', { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Bridge', exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await openSignIn(page);
  await requestCode(page);
  await enterCode(page, EMAIL_CODE);
  await page.getByRole('button', { name: 'Protect this device with a PIN', exact: true }).click();
  for (const name of ['Create a PIN', 'Confirm your PIN']) {
    const pin = page.getByRole('group', { name: new RegExp(`^${name}\\.`) });
    await expect(pin).toBeVisible();
    await pin.pressSequentially(PIN);
  }
  const announcement = page.getByRole('dialog', { name: "What's New", exact: true });
  await expect(announcement).toBeVisible();
  await announcement.getByRole('button', { name: 'Get Started', exact: true }).click();
  await expect(announcement).toHaveCount(0);
  const wallet = page.getByRole('button', { name: 'Wallet', exact: true });
  await expect(wallet).toBeVisible();
  await expect(wallet).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Bridge', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Bridge', exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await unlockWallet(page);
  await expect(wallet).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/screen=discover/);

  const discover = page.getByRole('button', { name: 'Discover', exact: true });
  await discover.click();
  await expect(discover).toHaveAttribute('aria-current', 'page');
  await page.goto('./surfaces/bridge/');
  await expect(page.getByRole('heading', { name: 'Bridge', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await unlockWallet(page);
  await expect(discover).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/screen=discover/);
});
