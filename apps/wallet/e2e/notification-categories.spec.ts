import { expect, test } from '@playwright/test';
import { openSignIn, requestCode, EMAIL_CODE } from './wallet';

test.use({ viewport: { width: 390, height: 844 } });

test('notification category choices survive reloading settings', async ({ page, context }) => {
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    const proxy = /^\/(?:wallet\/)?api\//.test(url.pathname);
    return local && !proxy ? route.continue() : route.abort();
  });
  await openSignIn(page);
  await requestCode(page);
  // Completing the code submits it automatically.
  await page.getByLabel('Email code').fill(EMAIL_CODE);
  await expect(page.getByRole('heading', { name: 'Protect this device with a PIN' })).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  const announcement = page.getByRole('dialog', { name: "What's New", exact: true });
  await expect(announcement).toBeVisible();
  await announcement.getByRole('button', { name: 'Get Started', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  await page.goto('/wallet/?screen=settings&page=notifications');
  await expect(page.getByRole('heading', { name: 'Protect this device with a PIN' })).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();

  const titles = [
    'Transaction received',
    'Transaction sent',
    'Price alerts',
    'Security alerts',
    'Network updates',
  ];
  for (const title of titles) {
    const control = page.getByRole('switch', { name: title });
    await expect(control).toBeVisible();
    await expect(control).toBeChecked();
  }
  await page.getByRole('switch', { name: 'Transaction sent' }).click();
  await page.getByRole('switch', { name: 'Network updates' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Protect this device with a PIN' })).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  for (const title of titles) {
    const control = page.getByRole('switch', { name: title });
    await expect(control).toBeVisible();
    if (title === 'Transaction sent' || title === 'Network updates') {
      await expect(control).not.toBeChecked();
    } else {
      await expect(control).toBeChecked();
    }
  }
  const securityRow = page.locator('[data-ui="list-row"]').filter({
    has: page.getByRole('switch', { name: 'Security alerts' }),
  });
  await expect(securityRow).toContainText(
    'No security alerts are sent yet; your choice is kept for when they are'
  );
});
