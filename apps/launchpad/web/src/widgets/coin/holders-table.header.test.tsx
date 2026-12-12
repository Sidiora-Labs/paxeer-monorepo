import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decodeV2Contract } from '@kindle/sdk';
import { afterEach, expect, test, vi } from 'vitest';
import type { PoolSnapshot } from '@/core/market/pool-resolver';
import * as holdersRead from '@/core/market/use-holders';
import * as identitiesRead from '@/core/market/use-wallet-identities';
import { queryKeys } from '@/core/query-keys';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { shortAddress } from '@/utils/format';
import HoldersTable from './holders-table';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as typeof import('jsdom');
const response = decodeV2Contract('PoolDetailResponse', v2Reads.responses.poolDetailReal.body);
const detail = response.data;
const wallet = detail.pool.creator.toLowerCase();
const snapshot: PoolSnapshot = {
  pool: { chainId: '125', poolAddress: detail.pool.poolAddress, tokenAddress: detail.token.address },
  token: { ...detail.token, decimals: 6, decimalsQuality: 'verified', totalSupplyRaw: '1000000000', supplyQuality: 'verified' },
  stats: { ...detail.stats, spotPriceWad: '1000000000000000000' },
  metadata: null,
  creator: wallet,
  createdAt: null,
  generatedAt: response.generatedAt,
  resolvedBy: 'detail',
  unavailable: { stats: null, metadata: null, registry: null },
};
const clients: QueryClient[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const client of clients.splice(0)) client.clear();
});

function renderHolders() {
  const page: holdersRead.HoldersPage = {
    rows: [{ wallet, tokenAddress: detail.token.address, balanceRaw: '250000000', share: { numerator: '250000000', denominator: '1000000000' } }],
    response: null,
    canonical: null,
    legacyShare: null,
    legacySource: null,
    nextCursor: null,
  };
  vi.spyOn(holdersRead, 'useHolders').mockReturnValue({ state: 'ready', data: page });
  const identity: identitiesRead.WalletIdentity = {
    wallet, displayName: null, avatarUrl: null, shortAddress: shortAddress(wallet), profile: null, resolution: 'profile',
  };
  vi.spyOn(identitiesRead, 'useWalletIdentities').mockReturnValue({
    identities: { [wallet]: identity }, isPending: false, label: () => shortAddress(wallet),
  });
  const client = new QueryClient();
  clients.push(client);
  client.setQueryData(queryKeys.poolSnapshot(snapshot.pool.poolAddress), snapshot);
  return JSDOM.fragment(renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <HoldersTable poolAddress={snapshot.pool.poolAddress} />
    </QueryClientProvider>,
  ));
}

function holdersHeaderIsSentenceCase() {
  const markup = renderHolders();
  const cells = Array.from(markup.querySelectorAll('thead th'));
  expect(cells).toHaveLength(5);
  expect(cells.map(cell => cell.textContent)).toEqual([
    'Rank / Holder', 'Held, sorted descending', '% supply, sortable', 'Position', 'Profit / Avg entry / Bought',
  ]);
  for (const cell of cells) {
    const tokens = (cell.getAttribute('class') ?? '').split(/\s+/);
    // Sentence case, 13 px regular, muted: the shared sort header's look, with no case or tracking utility of its own.
    expect(tokens.filter(token => /(^|:)(uppercase|lowercase|capitalize|normal-case|tracking-.*)$/.test(token))).toEqual([]);
    expect(tokens.filter(token => /^font-(bold|semibold|medium)$/.test(token))).toEqual([]);
    expect(tokens).toEqual(expect.arrayContaining(['text-sm', 'font-normal']));
    expect(tokens).not.toContain('text-text-faint');
    // Muted, the sorted column too.
    expect(tokens).toContain('text-text-muted');
    expect(tokens).not.toContain('text-text');
    for (const element of cell.querySelectorAll('*')) {
      expect((element.getAttribute('class') ?? '').split(/\s+/).filter(token => /(^|:)(uppercase|tracking-.*)$/.test(token))).toEqual([]);
    }
  }
}
test(holdersHeaderIsSentenceCase.name, holdersHeaderIsSentenceCase);
