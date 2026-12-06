import { expect, test, type Page } from '@playwright/test';

const address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const phrase = 'test test test test test test test test test test test junk';

async function restoreWallet(page: Page) {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort();
    if (url.pathname.includes('/api/')) {
      return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    }
    return route.continue();
  });
  await page.goto('/wallet/');
  await page.getByRole('button', { name: 'Use a recovery phrase or key', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Use your own keys', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Restore a wallet/ }).click();
  for (const [index, word] of phrase.split(' ').entries()) {
    await page.locator('[data-word-field]').nth(index).fill(word);
  }
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create a PIN', exact: true })).toBeVisible();
  await page.locator('[data-part="pin-field"]').pressSequentially('246810');
  await expect(page.getByRole('heading', { name: 'Confirm your PIN', exact: true })).toBeVisible();
  await page.locator('[data-part="pin-field"]').pressSequentially('246810');
  const open = page.getByRole('button', { name: 'Open wallet', exact: true });
  const skip = page.getByRole('button', { name: 'Not now', exact: true });
  await expect(open.or(skip)).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await open.click();
  await page.getByRole('button', { name: "Close What's New", exact: true }).click();
  await expect(page.getByRole('button', { name: 'Receive', exact: true })).toBeVisible();
}

async function openReceive(page: Page) {
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.locator('[data-receive-page="address"]')).toBeVisible();
}

function addressToast(page: Page) {
  return page.locator('[data-ui="toast"]').filter({ hasText: 'Address copied' });
}

test.use({
  viewport: { width: 390, height: 844 },
  permissions: ['clipboard-read', 'clipboard-write'],
});

test('phone Receive, Accounts and account edit confirm address copies', async ({ page }) => {
  await restoreWallet(page);
  await openReceive(page);
  const fullAddress = page.locator('[data-receive-address] .font-mono');
  await expect(fullAddress).toHaveText(address);
  await expect(fullAddress).toBeVisible();
  const qr = await page.locator('[data-receive-page] [data-ui="qr-card"]').boundingBox();
  const text = await fullAddress.boundingBox();
  expect(qr).not.toBeNull();
  expect(text).not.toBeNull();
  expect(text!.y).toBeGreaterThanOrEqual(qr!.y + qr!.height);
  const copy = page.getByRole('button', { name: 'Copy address', exact: true });
  await copy.click();
  await expect(copy.getByText('Copied', { exact: true })).toBeVisible();
  await expect(addressToast(page)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);

  await page.keyboard.press('Escape');
  await expect(page.locator('[data-receive-page]')).toBeHidden();
  await expect(addressToast(page)).toBeHidden();
  await page.locator('[data-shell-account]:visible').click();
  await page.getByRole('button', { name: 'Copy address', exact: true }).click();
  await expect(addressToast(page)).toBeVisible();

  await expect(addressToast(page)).toBeHidden();
  await page.getByRole('button', { name: 'Edit account: Account 1', exact: true }).click();
  await page.getByRole('button', { name: 'Copy address', exact: true }).click();
  await expect(addressToast(page)).toBeVisible();
});

test('Receive gives visible feedback when clipboard writeText refuses', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: () => Promise.reject(new Error('Copy refused')),
    });
  });
  await restoreWallet(page);
  await openReceive(page);
  const copy = page.getByRole('button', { name: 'Copy address', exact: true });
  await copy.click();
  const copied = copy.getByText('Copied', { exact: true });
  const failed = page
    .locator('[data-ui="toast"][data-variant="destructive"]')
    .filter({ hasText: 'The address could not be copied' });
  await expect(copied.or(failed).filter({ visible: true })).toBeVisible();
});
