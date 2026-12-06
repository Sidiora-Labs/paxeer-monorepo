import { errors, expect, test } from '@playwright/test';
import { EMAIL_CODE, enterCode, openSignIn, requestCode } from './wallet';

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

test('both swap token searches show No tokens found when nothing matches', async ({ page }) => {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      await route.abort();
    } else if (url.pathname.includes('/api/')) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'unavailable' }),
      });
    } else {
      await route.continue();
    }
  });

  await openSignIn(page);
  await requestCode(page);
  const protectDevice = page.getByRole('heading', { name: 'Protect this device with a PIN' });
  page.setDefaultTimeout(5000);
  try {
    await enterCode(page, EMAIL_CODE);
  } catch (error) {
    // Completing the code can submit it before the helper clicks Verify code.
    if (!(error instanceof errors.TimeoutError)) throw error;
    await expect(protectDevice).toBeVisible();
  } finally {
    page.setDefaultTimeout(test.info().project.use.actionTimeout ?? 0);
  }
  await expect(protectDevice).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await page
    .getByRole('dialog', { name: "What's New", exact: true })
    .getByRole('button', { name: 'Get Started', exact: true })
    .click();
  const swap = page.getByRole('navigation').getByRole('button', { name: 'Swap', exact: true });
  await expect(swap).toBeVisible();
  await swap.click();

  await page.getByRole('button', { name: 'Select receive token', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search tokens', exact: true }).fill('zzzz');
  await expect(page.getByText('No tokens found', { exact: true })).toBeVisible({ timeout: 2000 });

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Select pay token', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search tokens', exact: true }).fill('zzzz');
  await expect(page.getByText('No tokens found', { exact: true })).toBeVisible({ timeout: 2000 });
});
