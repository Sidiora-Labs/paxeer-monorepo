import { env } from 'node:process';
import React from 'react';

import * as stats from 'mocks/stats';
import { baseResponse } from 'mocks/txs/internalTxs';
import * as txStats from 'mocks/txs/stats';
import { base, base2, base3, withTokenTransfer } from 'mocks/txs/tx';
import type { TestFnArgs } from 'playwright/lib';
import { expect, test } from 'playwright/lib';

import InternalTxs from './InternalTxs';
import KettleTxs from './KettleTxs';
import Transaction from './Transaction';
import Transactions from './Transactions';

const cases = [
  [ 'transactions', 'data', '/txs' ],
  [ 'transactions', 'empty', '/txs' ],
  [ 'transactions', 'loading', '/txs' ],
  [ 'transaction', 'data', '/tx/[hash]' ],
  [ 'internal', 'data', '/internal-txs' ],
  [ 'kettle', 'data', '/txs/kettle/[hash]' ],
] as const;

for (const width of [ 1440, 390 ]) {
  for (const mode of [ 'light', 'dark' ] as const) {
    for (const [ name, state, pathname ] of cases) {
      const checkFrame = async({ page, render, mockApiResponse, mockEnvs }: TestFnArgs) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.emulateMedia({ colorScheme: mode });
        await mockEnvs([ [ 'NEXT_PUBLIC_STATS_API_HOST', '' ] ]);
        await page.route('**/icons/sprite.svg', route => route.fulfill({ path: 'public/icons/sprite.svg', contentType: 'image/svg+xml' }));
        await page.route('**/assets/network/icon.svg', route => route.fulfill({ path: 'public/static/paxeer-x/icon.svg', contentType: 'image/svg+xml' }));
        const hash = name === 'kettle' ? base.from.hash : withTokenTransfer.hash;
        const pathParams = { hash };
        const batch = { items: state === 'empty' ? [] : [ base, base2, base3 ], next_page_params: null };
        await mockApiResponse('general:stats', stats.base);
        await mockApiResponse('general:txs_stats', txStats.base);
        const url = await mockApiResponse('general:txs_validated', batch, { queryParams: { filter: 'validated' } });
        if (state === 'loading') {
          await page.route(url, () => undefined);
        }
        await mockApiResponse('general:tx', withTokenTransfer, { pathParams });
        await mockApiResponse('general:tx_token_transfers', { items: withTokenTransfer.token_transfers ?? [], next_page_params: null }, { pathParams });
        await mockApiResponse('general:tx_state_changes', { items: [], next_page_params: { items_count: 0, state_changes: null } }, { pathParams });
        await mockApiResponse('general:internal_txs', baseResponse, { queryParams: { transaction_hash: '' } });
        await mockApiResponse('general:txs_execution_node', batch, { pathParams });

        const subject = { transactions: <Transactions/>, internal: <InternalTxs/>, kettle: <KettleTxs/>, transaction: <Transaction/> }[name];
        await render(<main style={{ maxWidth: 1360, margin: 'auto', paddingInline: width === 390 ? 16 : 0 }}>{ subject }</main>, {
          hooksConfig: { router: { pathname, query: pathname.includes('[hash]') ? { hash } : {} } },
        });
        await expect(page.locator('html')).toHaveClass(new RegExp(mode));
        if (name === 'transaction') {
          await expect(page.locator('[data-tx-info]')).toHaveAttribute('aria-busy', 'false');
        } else if (state === 'empty') {
          await expect(page.getByText('There are no matching entries')).toBeVisible();
        } else if (state === 'loading') {
          await expect(page.locator('tbody tr').first()).toBeVisible();
        } else {
          await expect(page.locator('tbody tr')).toHaveCount(3);
        }
        await page.evaluate(() => document.fonts.ready);
        if (env.LPW_OUT) {
          await page.screenshot({ path: `${ env.LPW_OUT }/frames/${ name }.${ state }.${ width }.${ mode }.png`, fullPage: true });
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        if (name === 'transactions' && state === 'data') {
          await page.getByRole('button', { name: 'Transaction preview' }).first().click();
          await expect(page.locator('[data-preview-body]')).toBeVisible();
          await page.keyboard.press('Escape');
          await page.getByRole('button', { name: 'Toggle time format' }).click();
          await expect(page.getByRole('columnheader', { name: /Date/ })).toBeVisible();
        }
        if (name === 'transaction') {
          await page.getByRole('button', { name: '+ Click to show more' }).click();
          await expect(page.getByText('Raw input', { exact: true })).toBeVisible();
        }
      };
      test(`${ name } ${ state } ${ width } ${ mode }`, checkFrame);

    }
  }
}
