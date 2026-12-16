import { expect, test } from '@playwright/test';
import { EMAIL_CODE, enterCode, openSignIn, requestCode } from './wallet';

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Discover browser at ${viewport.width}`, () => {
    test.use({ viewport, actionTimeout: 10_000, navigationTimeout: 10_000 });

    test('catalog apps stay in the wallet and offer an explicit outside fallback', async ({
      page,
      context,
    }) => {
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.hostname !== '127.0.0.1' || url.pathname.includes('/api/')) {
          return route.fulfill({ status: 503, json: { error: 'unavailable' } });
        }
        return route.continue();
      });
      await openSignIn(page);
      await requestCode(page);
      const protection = page.getByRole('heading', { name: 'Protect this device with a PIN' });
      page.setDefaultTimeout(5_000);
      try {
        await enterCode(page, EMAIL_CODE);
      } catch (error) {
        // Completing the code can submit before the helper clicks Verify code.
        if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error;
        await expect(protection).toBeVisible();
      } finally {
        page.setDefaultTimeout(10_000);
      }
      await expect(protection).toBeVisible();
      await page.getByRole('button', { name: 'Not now', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
      await page.getByRole('button', { name: "Close What's New", exact: true }).click();
      await page.getByRole(viewport.width < 1024 ? 'button' : 'link', {
        name: 'Discover', exact: true,
      }).click();

      for (const [id, address] of [
        ['sidiora', 'https://app.hyperpax.xyz/'],
        ['explorer', 'https://paxscan.io/'],
      ]) {
        await expect(page.locator('[data-discover-app=colosseum]')).toHaveCount(0);
        await expect(page.locator('[data-discover-app=kindlelaunch]')).toHaveCount(0);
        // The catalog follows the featured carousel, which also includes PaxScan.
        const tile = page.locator(`[data-discover-app=${id}]`).last();
        const pagesBefore = context.pages().length;
        await tile.click();
        await expect(page).toHaveURL(/screen=browser/);
        await expect(
          page.getByRole('heading', { name: 'Browser', exact: true }).last()
        ).toBeVisible();
        await expect(page.getByRole('textbox', { name: 'Website address' })).toHaveValue(address);
        await expect(
          page.getByText('The browser is not available.', { exact: true })
        ).toBeVisible();
        expect(context.pages()).toHaveLength(pagesBefore);
        await expect(page.locator('iframe, frame, object, embed')).toHaveCount(0);

        await context.route(`${new URL(address).origin}/**`, (route) =>
          route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><title>Catalog app</title><p>Catalog app</p>',
          })
        );
        const popupPromise = context.waitForEvent('page');
        await page.getByRole('button', { name: 'Open in a new tab', exact: true }).click();
        const popup = await popupPromise;
        await expect(popup).toHaveURL(address);
        expect(context.pages()).toHaveLength(pagesBefore + 1);
        expect(await popup.evaluate(() => window.opener)).toBeNull();
        await popup.close();
        await page.goBack();
        await expect(page).toHaveURL(/screen=discover/);
      }
    });
  });
}
