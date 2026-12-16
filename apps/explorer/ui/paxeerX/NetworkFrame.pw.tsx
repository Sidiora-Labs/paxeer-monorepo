import { expect, test } from '@playwright/experimental-ct-react';
import type { Page } from '@playwright/test';
import { env } from 'node:process';
import React from 'react';

import type { InferenceDeal, InferenceRoom, InferenceReceipt } from 'lib/api/services/general/paxeerXInference';
import { allEnabled } from 'mocks/paxeerX/capabilities';
import { markets, marketUpdatesPage, priceUpdate, updateHash } from 'mocks/paxeerX/feed';
import { evmAddress, unifiedAccount } from 'mocks/paxeerX/unifiedAccount';
import { PAXEER_X_KERNEL_RECEIPTS_ITEM, PAXEER_X_RECEIPTS_ITEM } from 'stubs/paxeerXLists';

import NetworkFrame from './NetworkFrame';

const id = (byte: string) => byte.repeat(32);

// Recorded decoder answers asserted in rpc/px_node_root_inference_test.go, TestPxNodeRootInferenceDecoders.
const room: InferenceRoom = {
  room_id: id('01'), host_key: id('02'), model_digest: id('03'), runtime_digest: id('04'),
  profile: {
    minimum_bond: '100', canary_ratio_bps: 100, lap_size_tokens: '32', challenge_window_blocks: '10',
    slash_fraction_bps: 500, host_share_bps: 1000, protocol_share_bps: 100, settlement_account: id('05'),
  },
  state: 0, opened_at_epoch: '6', open_asks: [ id('07') ], open_bids: [ id('08') ],
  ask_streams: [ { ask_id: id('07'), stream_id: id('00'), stream: null } ],
};

const deal: InferenceDeal = {
  room_id: id('01'), deal_id: id('09'), ask_id: id('07'), agreed_price_per_thousand_tokens: '2500',
  roster_digest: id('0a'), state: 1,
  layers: [ { bid_id: id('08'), first_layer: 0, end_layer: 16 }, { bid_id: id('0b'), first_layer: 16, end_layer: 32 } ],
  settled_tokens: '9007199254740993', settled_amount_owed: '1329227995784915872903807060280344583',
};

const receipt: InferenceReceipt = {
  deal_id: id('09'), first_lap_index: '4', last_lap_index: '7', cumulative_tokens: '9007199254740993',
  batch_digest: id('10'), countersign_quorum: 2,
};

const chain = {
  id: 7, name: 'launch-demo', operator: '0x1111111111111111111111111111111111111111',
  status: 'active', chain_id: 125000007, created_height: 42, bond: '1000000000000000000',
  gas_allowance: 500000, byte_allowance: 65536, fee_share_bps: 100,
};
const activity = {
  id: '9007199254741034', chain: 'pax:7', height_or_seq: '56', tx_id: 'transfer-7-44', ordinal: '0', decoded: {},
  kind: 'native', direction: 'out', account: chain.operator, counterparty: null, asset: 'PAX', amount: '1',
  tx_index: '0', log_index: '0', 'final': false, final_basis: 'block_commit',
  stability: { level: 'reversible', source: 'block_commit', finalized_boundary: null },
  settlement: { level: 'unverified', source: null, reason: 'no_verified_checkpoint_evidence' },
};
const event = {
  id: activity.id, chain: activity.chain, height_or_seq: '56', tx_id: 'event-7-44', ordinal: '0', decoded: {},
  source: 'chain-transaction', name: 'transaction', contract: null, account: chain.operator,
};
const answers: Record<string, unknown> = {
  '/feed/markets': markets,
  '/markets/0/updates': marketUpdatesPage,
  [`/updates/${ updateHash }`]: priceUpdate,
  '/unified': unifiedAccount,
  '/capabilities': allEnabled,
  '/archive/receipts': { items: [ PAXEER_X_RECEIPTS_ITEM, PAXEER_X_KERNEL_RECEIPTS_ITEM ], next_page_params: null },
  [`/receipts/${ PAXEER_X_RECEIPTS_ITEM.id }`]: PAXEER_X_RECEIPTS_ITEM,
  '/v1/chains': { chains: [ chain ] },
  '/v1/chains/7': chain,
  '/7/summary': { id: 7, tx_count: 45, gas_used: 945000, last_height: 100 },
  '/7/transfers': { version: 1, items: [ activity ], next_cursor: null },
  '/7/events': { version: 1, items: [ event ], next_cursor: null },
};
const inference: Record<string, unknown> = {
  px_getInferenceRooms: [ room ], px_getInferenceRoom: room, px_getInferenceDeal: deal, px_getInferenceReceipts: [ receipt ],
};

async function intercept(page: Page, state: string) {
  await page.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.endsWith('/icons/sprite.svg')) return route.fulfill({ path: 'public/icons/sprite.svg', contentType: 'image/svg+xml' });
    if (path.endsWith('/api/inference')) return route.fulfill({ json: { result: inference[request.postDataJSON().method] } });
    if (path.endsWith('/feed/markets')) {
      if (state === 'loading') return;
      if (state === 'empty') return route.fulfill({ json: { ...markets, items: [] } });
    }
    const key = Object.keys(answers).find(suffix => path.endsWith(suffix));
    if (key) return route.fulfill({ json: answers[key] });
    if (![ 'localhost', '127.0.0.1', '[::1]' ].includes(url.hostname) || path.startsWith('/api/')) return route.abort();
    return route.continue();
  });
}

async function selectView(page: Page, name: string, state: string) {
  if (state === 'observations') await page.getByRole('tab', { name: 'Observations' }).click();
  if (state === 'expanded') await page.locator('[data-toggle]').click();
  if (name === 'inference') {
    await page.getByRole('button', { name: /Open room/ }).first().click();
    await page.getByLabel('Deal ID').fill(deal.deal_id);
    await page.getByRole('button', { name: 'Look up deal' }).click();
  }
  if (state === 'empty') await expect(page.getByText('There are no price feed markets.')).toBeVisible();
  if (name === 'receipts') await expect(page.locator('[data-receipt]')).toHaveCount(2, { timeout: 20000 });
}

const cases = [
  [ 'feed', 'data', '[data-market="0"]' ], [ 'feed', 'empty', 'aside' ], [ 'feed', 'loading', '[role=status]' ],
  [ 'market', 'data', '[data-update]' ], [ 'market', 'observations', '[data-observation]' ],
  [ 'update', 'data', '[data-price-update]' ], [ 'update', 'expanded', '[data-field=gas]' ],
  [ 'account', 'identities', '[data-identity]' ], [ 'account', 'activity', '[data-activity]' ], [ 'account', 'assets', '[data-asset]' ],
  [ 'inference', 'data', '[data-receipt]' ], [ 'receipts', 'data', '[data-receipt]' ],
  [ 'receipt', 'data', '[data-receipt-details-card]' ], [ 'chains', 'data', '[data-chain-id]' ], [ 'chain', 'data', 'table[aria-label=events]' ],
] as const;

for (const [ name, state, ready ] of cases) {
  const query = {
    id: name === 'market' ? '0' : PAXEER_X_RECEIPTS_ITEM.id,
    hash: name === 'account' ? evmAddress : updateHash,
    tab: state,
  };
  for (const width of [ 1440, 390 ]) {
    for (const mode of [ 'light', 'dark' ] as const) {
      const path = env.LPW_OUT?.concat(`/frames/${ name }.${ state }.${ width }.${ mode }.png`);
      test(`${ name }.${ state }.${ width }.${ mode }`, async({ page, mount }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await intercept(page, state);
        await mount(<NetworkFrame name={ name } mode={ mode }/>, { hooksConfig: { router: { isReady: true, query } } });
        await selectView(page, name, state);
        await expect(page.locator(ready).first()).toBeAttached();
        await expect(page.locator('html')).toHaveClass(new RegExp(mode));
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path, fullPage: true });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      });
    }
  }
}
