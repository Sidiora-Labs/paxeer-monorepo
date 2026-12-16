import React from 'react';

import { token as contract } from 'mocks/address/address';
import { tokenInfo, tokenCounters } from 'mocks/tokens/tokenInfo';
import { test, expect } from 'playwright/lib';
import Token from 'ui/pages/Token';
import Layout from 'ui/shared/layout/Layout';

test('token visual system +@dark-mode', async({ render, mockApiResponse, page }) => {
  const hash = tokenInfo.address_hash;
  const pathParams = { hash };
  await mockApiResponse('general:token', tokenInfo, { pathParams });
  await mockApiResponse('general:address', contract, { pathParams });
  await mockApiResponse('general:token_counters', tokenCounters, { pathParams });
  const component = await render(<Layout><Token/></Layout>, {
    hooksConfig: { router: { pathname: '/token/[hash]', query: { hash, tab: 'markets' }, isReady: true } },
  });
  await expect(component.locator('[data-token-markets]')).toBeVisible();
  await expect(component.locator('h1')).toHaveText('Token');
  const mode = await page.evaluate(() => window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  await expect(page.locator('html')).toHaveClass(new RegExp(mode));
  await expect(component.locator('[data-token-details] h2')).toHaveText([ 'Overview', 'Market', 'Other Info' ]);
  await expect(component).toHaveScreenshot();
});
