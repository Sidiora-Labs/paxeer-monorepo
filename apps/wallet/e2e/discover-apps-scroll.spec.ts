import { expect, test } from '@playwright/test';
import { bottomTab, EMAIL_CODE, openSignIn, requestCode } from './wallet';

test.use({ viewport: { width: 412, height: 839 } });

test('Apps lands below the sticky Discover search', async ({ page }) => {
  // Keep the catalog layout independent of market availability.
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname.includes('/api/sdk/ranking/rankings/')) {
      return route.fulfill({
        json: {
          category: 'trending',
          items: Array.from({ length: 10 }, (_, index) => ({
            poolAddress: `0x${(index + 1).toString(16).padStart(40, '0')}`,
            rank: index + 1,
            score: 10 - index,
          })),
          total: 10,
          limit: 20,
          offset: 0,
        },
      });
    }
    if (url.pathname.includes('/api/sdk/stats/')) return route.fulfill({ json: {} });
    if (url.pathname.includes('/api/')) {
      return route.fulfill({ status: 503, json: { error: 'unavailable' } });
    }
    return route.continue();
  });

  await openSignIn(page);
  await requestCode(page);
  // Completing the email code submits it automatically.
  await page.getByLabel('Email code').fill(EMAIL_CODE);
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await page.getByRole('button', { name: "Close What's New", exact: true }).click();
  await bottomTab(page, 'Discover').click();
  const discover = page.locator('[data-view="discover"]');
  const title = discover.getByRole('heading', { name: 'Apps', exact: true });
  const firstApp = discover
    .getByRole('list', { name: 'Apps', exact: true })
    .getByRole('listitem')
    .first();
  const search = page.getByPlaceholder('Search apps, tokens, names');
  const scroller = page.locator('[data-frame-id="root:discover"] [data-shell-frame]');
  await expect(discover.locator('[data-source="ranking"]')).toHaveCount(10);
  await discover.getByRole('button', { name: 'Apps', exact: true }).click();

  let previous = -1;
  let stable = 0;
  await expect
    .poll(
      async () => {
        const top = await scroller.evaluate((element) => element.scrollTop);
        stable = top > 0 && Math.abs(top - previous) < 0.5 ? stable + 1 : 0;
        previous = top;
        return stable;
      },
      { intervals: [100], timeout: 10_000 }
    )
    .toBeGreaterThanOrEqual(3);

  const searchBox = await search.boundingBox();
  const titleBox = await title.boundingBox();
  const appBox = await firstApp.boundingBox();
  expect(searchBox).not.toBeNull();
  expect(titleBox).not.toBeNull();
  expect(appBox).not.toBeNull();
  const searchBottom = searchBox!.y + searchBox!.height;
  expect(titleBox!.y).toBeGreaterThanOrEqual(searchBottom);
  expect(appBox!.y).toBeGreaterThanOrEqual(searchBottom);
  await expect(firstApp).toBeInViewport({ ratio: 1 });
});
