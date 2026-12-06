import { expect, test } from '@playwright/test';
import { signIn } from './wallet';

test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    const proxy = /^\/(?:wallet\/)?api\//.test(url.pathname);
    return local && !proxy ? route.continue() : route.abort();
  });
});

test('Settings is the fifth phone tab and its pages are two taps from Wallet', async ({ page }) => {
  await signIn(page);
  const navigation = page.getByRole('navigation', { name: 'Main', exact: true });
  const buttons = navigation.getByRole('button');
  await expect(buttons).toHaveCount(5);
  await expect(buttons).toHaveText(['Wallet', 'Swap', 'Activity', 'Discover', 'Settings']);
  for (const label of ['Wallet', 'Swap', 'Activity', 'Discover', 'Settings']) {
    await expect(navigation.getByRole('button', { name: label, exact: true })).toHaveCount(1);
  }

  const openSettings = async () => {
    await navigation.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Sign out/ })).toBeVisible();
    await expect(page.locator('[data-shell-sheet]')).toHaveCount(1);
    await expect(page.locator('[data-shell-sheet]')).toHaveAttribute(
      'data-shell-sheet',
      'settings'
    );
    await expect(page.locator('[data-shell-sheet="accounts"]')).toHaveCount(0);
    const frames = await page.evaluate(() =>
      window.history.state.paxportLocation.sheets.map((sheet: { route: { name: string } }[]) =>
        sheet.map((frame) => frame.route.name)
      )
    );
    expect(frames).toEqual([['settings']]);
  };

  const closeSettings = async () => {
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.locator('[data-shell-sheet]')).toHaveCount(0);
    await expect(navigation).toBeVisible();
    await expect(navigation.getByRole('button', { name: 'Wallet', exact: true })).toHaveAttribute(
      'aria-current',
      'page'
    );
    await expect(page).toHaveURL(/\/wallet\/$/);
  };

  await openSettings();
  await closeSettings();
  for (const label of ['Contacts', 'Connected apps', 'Display preferences']) {
    await openSettings();
    await page.getByRole('button', { name: new RegExp(`^${label}`) }).click();
    await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await closeSettings();
  }

  await page.setViewportSize({ width: 360, height: 844 });
  await expect(navigation).toBeVisible();
  await expect(buttons).toHaveCount(5);
  for (const button of await buttons.all()) {
    await expect(button).toBeVisible();
    const dimensions = await button.evaluate((element) => {
      const label = element.querySelector('span')!;
      return {
        width: element.getBoundingClientRect().width,
        labelWidth: label.getBoundingClientRect().width,
        labelScroll: label.scrollWidth,
        labelClient: label.clientWidth,
      };
    });
    expect(dimensions.width).toBeGreaterThanOrEqual(44);
    expect(dimensions.labelScroll).toBeLessThanOrEqual(dimensions.labelClient);
    expect(dimensions.labelWidth).toBeLessThanOrEqual(dimensions.width);
  }
});

test.describe('desktop navigation', () => {
  test.use({ viewport: { width: 1280, height: 844 } });

  test('sign-in keeps four page links and opens Receive', async ({ page }) => {
    await signIn(page);
    const navigation = page.locator('[data-page-links]');
    const links = navigation.getByRole('link');
    await expect(navigation).toBeVisible();
    await expect(links).toHaveCount(4);
    await expect(links).toHaveText(['Wallet', 'Swap', 'Activity', 'Discover']);
    await expect(navigation.getByRole('link', { name: 'Wallet', exact: true })).toHaveAttribute(
      'aria-current',
      'page'
    );
    await expect(page.getByRole('navigation', { name: 'Main', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Receive', exact: true })).toBeVisible();
  });
});
