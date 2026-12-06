import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { EMAIL_CODE, enterCode, openSignIn, requestCode } from './wallet';

declare global {
  interface Window {
    __layoutMarker?: number;
  }
}

async function useLocalServices(context: BrowserContext) {
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    // Portfolio and market proxies are unnecessary for a shell layout change.
    const proxy = /^\/(?:wallet\/)?api\//.test(url.pathname);
    return local && !proxy ? route.continue() : route.abort();
  });
}

test.beforeEach(async ({ context }) => {
  await useLocalServices(context);
});

async function signIn(page: Page) {
  await openSignIn(page);
  await requestCode(page);
  const protection = page.getByRole('heading', { name: 'Protect this device with a PIN' });
  page.setDefaultTimeout(5_000);
  try {
    await enterCode(page, EMAIL_CODE);
  } catch (error) {
    // Completing the code auto-submits before the helper can click Verify code.
    if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error;
    await expect(protection).toBeVisible();
  } finally {
    page.setDefaultTimeout(0);
  }
  await expect(protection).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
}

function phoneTabBar(page: Page) {
  return page.locator('nav.pax-bottom-nav');
}

function desktopSearch(page: Page) {
  return page.locator('[data-desktop-header="full"] [data-header-search]');
}

async function expectLayout(page: Page, iface: 'phone' | 'desktop') {
  await expect
    .poll(
      async () => ({
        interface: await page.locator('html').getAttribute('data-interface'),
        desktopSearch: await desktopSearch(page).isVisible(),
        phoneSwap: await phoneTabBar(page)
          .getByRole('button', { name: 'Swap', exact: true })
          .isVisible(),
        phoneTabBars: await phoneTabBar(page).count(),
      }),
      { timeout: 3_000 }
    )
    .toEqual({
      interface: iface,
      desktopSearch: iface === 'desktop',
      phoneSwap: iface === 'phone',
      phoneTabBars: iface === 'phone' ? 1 : 0,
    });
}

test('follows phone and desktop sizes without reloading the signed-in session', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(phoneTabBar(page).getByRole('button', { name: 'Swap', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-interface', 'phone');
  const url = page.url();
  await page.evaluate(() => {
    window.__layoutMarker = 1;
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await expectLayout(page, 'desktop');
  expect(await page.evaluate(() => window.__layoutMarker)).toBe(1);
  await expect(page).toHaveURL(url);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectLayout(page, 'phone');
  expect(await page.evaluate(() => window.__layoutMarker)).toBe(1);
  await expect(page).toHaveURL(url);
});

test('follows tablet split screen with a coarse pointer without reloading', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    hasTouch: true,
    isMobile: false,
    viewport: { width: 1024, height: 768 },
  });
  try {
    await useLocalServices(context);
    const page = await context.newPage();
    await signIn(page);
    await expect(desktopSearch(page)).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-interface', 'desktop');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const url = page.url();
    await page.evaluate(() => {
      window.__layoutMarker = 1;
    });

    await page.setViewportSize({ width: 600, height: 768 });
    await expectLayout(page, 'phone');
    expect(await page.evaluate(() => window.__layoutMarker)).toBe(1);
    await expect(page).toHaveURL(url);
    await expect(page.locator('html')).toHaveAttribute('data-interface-pointer', 'coarse');
  } finally {
    await context.close();
  }
});
