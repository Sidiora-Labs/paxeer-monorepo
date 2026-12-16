import { expect, test } from '@playwright/test';
import { signIn } from './wallet';

test.use({ viewport: { width: 390, height: 844 } });

test('an unknown transaction shows could not load and never Pending', async ({ page }) => {
  const hash = `0x${'0'.repeat(63)}1`;
  let detailReads = 0;
  let rpcReads = 0;
  await page.route('**/wallet/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith(`/transactions/${hash}`)) {
      detailReads++;
      await route.fulfill({ status: 404, json: { message: 'Not found' } });
    } else {
      await route.fulfill({ status: 200, json: { items: [], next_page_params: null } });
    }
  });
  await page.route('http://127.0.0.1:3098/rpc', async (route) => {
    const call = route.request().postDataJSON();
    if (call.method === 'eth_getTransactionByHash') {
      rpcReads++;
      expect(call.params).toEqual([hash]);
      await route.fulfill({ json: { jsonrpc: '2.0', id: call.id, result: null } });
    } else {
      await route.continue();
    }
  });
  page.setDefaultTimeout(15_000);
  try {
    await signIn(page);
  } catch (error) {
    // Completing the email code can submit before the explicit Verify click.
    if (
      !(await page
        .getByRole('heading', { name: 'Protect this device with a PIN', exact: true })
        .isVisible())
    )
      throw error;
    await page.getByRole('button', { name: 'Not now', exact: true }).click();
    await page.getByRole('button', { name: "Close What's New", exact: true }).click();
    await expect(page.getByRole('button', { name: /^Accounts,/ })).toBeVisible();
  }
  await page.addLocatorHandler(
    page.getByRole('heading', { name: 'Protect this device with a PIN', exact: true }),
    async () => {
      await page.getByRole('button', { name: 'Not now', exact: true }).click();
    }
  );
  await page.addInitScript(() => {
    const state = window as Window & { sawPending?: boolean };
    state.sawPending = false;
    new MutationObserver(() => {
      if (
        [...document.querySelectorAll('[data-ui="tx-detail"] h2')].some(
          (node) => node.textContent === 'Pending'
        )
      ) {
        state.sawPending = true;
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto(`./?screen=tx-detail&hash=${hash}`);
  const detail = page.locator('[data-ui="tx-detail"]');
  await expect(detail.getByText("Couldn't load this transaction.", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    detail.getByText('This transaction was not found on the network.', { exact: true })
  ).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  await expect(detail.getByRole('button', { name: 'View in explorer', exact: true })).toBeVisible();
  const settledDetailReads = detailReads;
  const settledRpcReads = rpcReads;
  expect(settledDetailReads).toBeGreaterThan(0);
  expect(settledRpcReads).toBeGreaterThan(0);
  const until = Date.now() + 20_000;
  while (Date.now() < until) {
    await expect(detail.getByText('Pending', { exact: true })).toHaveCount(0);
    expect(
      await page.evaluate(() => (window as Window & { sawPending?: boolean }).sawPending)
    ).toBe(false);
    await page.waitForTimeout(200);
  }
  expect(detailReads).toBe(settledDetailReads);
  expect(rpcReads).toBe(settledRpcReads);
});
