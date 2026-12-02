// @vitest-environment jsdom
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { act, createElement, useLayoutEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { initBlockscout, type TokenBalance } from '@/lib/data';
import { fetchPortfolio, fetchBalance } from '@/lib/api';
import { scopedQueryKey } from '@/lib/queries/scope';
import { setBalanceMasked } from './balanceMask';
import {
  clearBackgroundFailure,
  getBackgroundFailures,
} from '@/platform/status/background-failures';
import { queryKeys, usePortfolioQuery } from '@/lib/queries';
import { announceRpcChanged, PAXEER_CONFIG } from '@/lib/constants';
import { RECONCILE_DELAY_MS } from '@/lib/optimistic';
import { VIRTUAL_CHAIN_ID_BASE, virtualNetwork } from '@/lib/networks';
import {
  custodyChoiceRepository,
  preferencesRepository,
  portfolioFiltersRepository,
} from '@/platform/storage/repositories';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { TestInjectedProvider, announceInjected } from '@/wallet/test/injected';
import type { WalletConfig } from '@/wallet/config';
import { useSendForm, type SubmittedTransfer } from '@/widgets/send/useSendForm';
import { useSendableTokens } from '@/widgets/send/useSendableTokens';
import type { PortfolioHolding } from './holdingTypes';
import { ManageTokensSheet } from './ManageTokensSheet';
import { PortfolioWidget } from './PortfolioWidget';
import { TokenList } from './TokenList';
import { useApplyPendingSend } from './useApplyPendingSend';
import { pendingSendKey, scopedPendingSendsRepository } from './pendingSends';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ROOT_CHAIN = PAXEER_CONFIG.chainId;
const VIRTUAL_CHAIN = VIRTUAL_CHAIN_ID_BASE + 42;
const RECIPIENT = new ethers.Wallet(ethers.id('portfolio repair recipient')).address;
const OTHER = new ethers.Wallet(ethers.id('portfolio repair other account')).address;
const TOKEN_ADDRESSES = Array.from(
  { length: 5 },
  (_, i) => new ethers.Wallet(ethers.id(`portfolio token ${i}`)).address
);
const codec = new ethers.Interface([
  'function transfer(address to, uint256 amount) returns (bool)',
]);
type SendState = {
  form: ReturnType<typeof useSendForm>;
  tokens: ReturnType<typeof useSendableTokens>;
};
type Portfolio = Awaited<ReturnType<typeof fetchPortfolio>>;
let server: Server;
let serverUrl: string;
let peer: TestInjectedProvider;
let target: EventTarget;
let stopAnnouncement: () => void;
let client: QueryClient;
let root: Root | null;
let container: HTMLDivElement;
let latestSend: SendState | null;
let latestWallet: WalletContextValue | null;
let latestPortfolio: Portfolio | undefined;
let blockUntil: { current: number };
let config: WalletConfig;
let holdings: TokenBalance[];
let balances: Map<string, string>;
let requests: string[];
let failReads: boolean;
let priceStatus: number;
let portfolioBarrier: Promise<void> | undefined;
let priceBarrier: Promise<void> | undefined;
const marketBase = process.env.NEXT_PUBLIC_MARKET_DATA_API;

function tokenBalance(index: number, decimals = '0', value = '7', rate = '2'): TokenBalance {
  return {
    value,
    token_id: null,
    token_instance: null,
    token: {
      address_hash: TOKEN_ADDRESSES[index],
      name: `Portfolio token ${index}`,
      symbol: `UNIT${index}`,
      decimals,
      type: 'ERC-20',
      holders_count: '1',
      exchange_rate: rate,
      volume_24h: null,
      total_supply: value,
      icon_url: null,
      circulating_market_cap: null,
    },
  };
}
function respond(response: ServerResponse, body: unknown) {
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(body));
}
function queryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
}
beforeEach(async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  for (const failure of getBackgroundFailures()) clearBackgroundFailure(failure.id);
  localStorage.clear();
  sessionStorage.clear();
  setBalanceMasked(false);
  document.documentElement.setAttribute('data-interface', 'phone');
  expect(scopedPendingSendsRepository.read()).toEqual({});
  blockUntil = { current: 0 };
  peer = new TestInjectedProvider(ROOT_CHAIN);
  peer.authorised = true;
  target = new EventTarget();
  stopAnnouncement = announceInjected(target, peer).stop;
  custodyChoiceRepository.write('injected');
  holdings = TOKEN_ADDRESSES.map((_, i) => tokenBalance(i));
  balances = new Map([
    [peer.wallet.address.toLowerCase(), ethers.parseEther('12').toString()],
    [OTHER.toLowerCase(), ethers.parseEther('20').toString()],
  ]);
  requests = [];
  failReads = false;
  priceStatus = 200;
  portfolioBarrier = undefined;
  priceBarrier = undefined;
  latestSend = null;
  latestWallet = null;
  latestPortfolio = undefined;
  root = null;
  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname;
    requests.push(path);
    if (failReads) {
      const read = parseWalletReadRequest(url);
      for (const [key, value] of Object.entries(walletReadResponseHeaders(read)))
        response.setHeader(key, value);
      response.statusCode = 503;
      respond(response, { error: 'recorded temporary indexer failure' });
      return;
    }
    if (path === '/pax/price/') {
      await priceBarrier;
      response.statusCode = priceStatus;
      respond(response, {
        symbol: 'PAX',
        price: 2,
        timestamp: new Date().toISOString(),
        open: 2,
        high: 2,
        low: 2,
      });
      return;
    }
    const read = parseWalletReadRequest(url);
    for (const [key, value] of Object.entries(walletReadResponseHeaders(read)))
      response.setHeader(key, value);
    await portfolioBarrier;
    const match = path.match(/^\/api\/v2\/addresses\/(0x[0-9a-fA-F]{40})(.*)$/);
    if (!match) {
      response.statusCode = 404;
      respond(response, { error: `Unexpected route ${path}` });
      return;
    }
    switch (match[2]) {
      case '':
        respond(response, {
          hash: match[1],
          coin_balance: balances.get(match[1].toLowerCase()) ?? '0',
          exchange_rate: '1',
        });
        return;
      case '/token-balances':
        respond(response, holdings);
        return;
      case '/counters':
        respond(response, {
          transactions_count: '0',
          token_transfers_count: '0',
          gas_usage_count: '0',
          validations_count: '0',
        });
        return;
      default:
        response.statusCode = 404;
        respond(response, { error: `Unexpected suffix ${match[2]}` });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Portfolio fixture did not bind.');
  serverUrl = `http://127.0.0.1:${address.port}`;
  initBlockscout({ baseUrl: serverUrl });
  process.env.NEXT_PUBLIC_MARKET_DATA_API = serverUrl;
  config = {
    chainId: ROOT_CHAIN,
    gatewayUrl: serverUrl,
    rpcUrl: serverUrl,
    identityUrl: serverUrl,
    identityKey: 'unused-by-injected-wallet',
    authRedirectUrl: null,
  };
  client = queryClient();
  client.setQueryData(scopedQueryKey(['paxDayPrice']), 1);
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(async () => {
  try {
    await stop();
    client.clear();
    stopAnnouncement();
    container.remove();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
    await setImmediate();
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
    document.documentElement.removeAttribute('data-interface');
    if (marketBase === undefined) delete process.env.NEXT_PUBLIC_MARKET_DATA_API;
    else process.env.NEXT_PUBLIC_MARKET_DATA_API = marketBase;
  }
});
function SendProbe() {
  const wallet = useWallet();
  const form = useSendForm();
  const tokens = useSendableTokens(wallet.address ?? undefined);
  useLayoutEffect(() => {
    latestSend = { form, tokens };
    latestWallet = wallet;
  });
  return null;
}
function ApplyProbe({ address, loading = false }: { address: string; loading?: boolean }) {
  const portfolio = usePortfolioQuery(address);
  const guard = useRef(0);
  useApplyPendingSend({
    address,
    loading: loading || portfolio.isPending,
    optimisticBlockUntilRef: guard,
  });
  useLayoutEffect(() => {
    latestPortfolio = portfolio.data;
    blockUntil = guard;
  });
  return null;
}
function current() {
  if (!latestSend) throw new Error('Send producer is not mounted.');
  return latestSend;
}
async function until(check: () => boolean) {
  await expect
    .poll(
      async () => {
        await act(async () => {
          await setImmediate();
          await vi.advanceTimersByTimeAsync(0);
        });
        return check();
      },
      { timeout: 4000, interval: 20 }
    )
    .toBe(true);
}
async function advanceTo(timestamp: number) {
  expect(timestamp).toBeGreaterThanOrEqual(Date.now());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(timestamp - Date.now());
  });
}
async function mount(children: React.ReactElement) {
  await act(async () => {
    root ??= createRoot(container);
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(WalletProvider, {
          config,
          identity: null,
          eventTarget: target,
          children,
        }),
      })
    );
  });
}
async function stop() {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  latestSend = null;
  latestWallet = null;
  latestPortfolio = undefined;
}
async function readySend() {
  await mount(createElement(SendProbe));
  await until(() => latestWallet?.status === 'ready' && !!latestSend && !latestSend.tokens.loading);
}
async function submit(
  tokenAddress: string | undefined,
  amount: string
): Promise<SubmittedTransfer> {
  const token = current().tokens.tokens.find((item) => item.address === tokenAddress);
  if (!token) throw new Error('Production token list has no requested token.');
  await act(async () => {
    current().form.setTo(RECIPIENT);
    current().form.setAmount(amount);
  });
  const count = peer.sent.length;
  await act(async () => {
    await current().form.submit(token);
  });
  expect(current().form.error).toBe('');
  expect(peer.sent.length).toBe(count + 1);
  const transfer = current().form.transfer;
  if (!transfer) throw new Error('Real send producer did not submit.');
  expect(transfer.hash).toBe(ethers.Transaction.from(peer.sent[count]).hash);
  return transfer;
}
async function selectNetwork(chainId: number) {
  await act(async () => {
    preferencesRepository.update((value) => ({
      ...value,
      activeChainId: chainId === ROOT_CHAIN ? null : chainId,
      networks:
        chainId === ROOT_CHAIN
          ? value.networks
          : [
              {
                ...virtualNetwork(chainId, 'Portfolio tenant'),
                rpcUrl: 'https://rpc.fixture.invalid/chain/42',
              },
            ],
    }));
    announceRpcChanged();
  });
  peer.chainId = chainId;
  config = { ...config, chainId };
  await readySend();
  await until(() => latestWallet?.chainId === chainId);
}
function cached(address = peer.wallet.address) {
  const value = client.getQueryData<Portfolio>(queryKeys.portfolio(address));
  if (!value) throw new Error('Production portfolio cache is empty.');
  return value;
}
/** Row balances shown as `text` (the sub line reads "<balance> <symbol>"; the kit's measuring copy is skipped). */
function amountsShown(text: string) {
  return Array.from(
    container.querySelectorAll('[aria-label="Tokens"] li [data-role="row-amount"]')
  ).filter((item) => item.textContent?.startsWith(`${text} `));
}

async function portfolio_zero_decimals_all_layouts_and_unknown_precision() {
  const portfolio = await fetchPortfolio(peer.wallet.address);
  const props = {
    nativeBalance: '12',
    nativeValueUsd: 12,
    paxPrice: 1,
  };
  await mount(createElement(TokenList, { ...props, holdings: portfolio.token_holdings }));
  expect(amountsShown('7')).toHaveLength(5);
  expect(container.textContent).not.toContain('0.0000');
  for (const decimals of [null, undefined, -1, 37, 1.5, NaN, Infinity]) {
    const unknown: PortfolioHolding[] = portfolio.token_holdings.map((holding) => ({
      ...holding,
      decimals,
    }));
    await mount(createElement(TokenList, { ...props, holdings: unknown }));
    expect(container.querySelectorAll('[aria-label="Tokens"] li')).toHaveLength(6);
    expect(
      [...container.querySelectorAll('[aria-label="Tokens"] li')].filter((row) =>
        row.textContent?.includes('Amount unavailable')
      )
    ).toHaveLength(5);
    expect(amountsShown('7')).toHaveLength(0);
  }
  expect(requests.some((path) => path.endsWith('/token-balances'))).toBe(true);
}

function WalletTabWithManageSheet() {
  const [open, setOpen] = useState(false);
  return createElement(
    'div',
    null,
    createElement(PortfolioWidget, { onNavigate: () => {}, onManageTokens: () => setOpen(true) }),
    open
      ? createElement('div', { 'data-sheet': 'manage-tokens' }, createElement(ManageTokensSheet))
      : null
  );
}

function tokenListText() {
  return container.querySelector('[aria-label="Tokens"]')?.textContent ?? '';
}

function tokenRows() {
  return container.querySelectorAll('[aria-label="Tokens"] li[data-token-id]');
}

function toggle(name: string) {
  const control = container.querySelector<HTMLInputElement>(
    `[data-sheet] input[aria-label="${name}"]`
  );
  if (!control) throw new Error(`Missing real switch: ${name}`);
  control.click();
}

async function openManageTokens() {
  await act(async () => {
    const button = Array.from(container.querySelectorAll('button')).find((item) =>
      item.textContent?.trim().startsWith('Manage tokens')
    );
    if (!button) throw new Error('Missing real control: Manage tokens');
    button.click();
  });
  await until(() => !!container.querySelector('[data-sheet] input[aria-label="Show UNIT0"]'));
}

async function portfolio_filters_apply_to_cards_grid_and_small_portfolio_after_restart() {
  holdings[1] = tokenBalance(1, '0', '1', '0.1');
  client.setQueryData(queryKeys.paxPrice('PAX'), { latest: 0 });
  await mount(createElement(WalletTabWithManageSheet));
  await until(() => tokenListText().includes('Portfolio token 2'));
  expect(container.querySelectorAll('[aria-label="Tokens"]')).toHaveLength(1);
  await openManageTokens();
  await act(async () => {
    toggle('Show UNIT0');
  });
  await act(async () => {
    toggle('Hide dust (<$1)');
  });
  const view = tokenListText();
  expect(view).not.toContain('Portfolio token 0');
  expect(view).not.toContain('Portfolio token 1');
  expect(view).toContain('Portfolio token 2');
  expect(portfolioFiltersRepository.read()).toMatchObject({
    hideDust: true,
    hiddenTokens: [TOKEN_ADDRESSES[0].toLowerCase()],
  });
  await stop();
  client.clear();
  client = queryClient();
  holdings = holdings.slice(0, 2);
  client.setQueryData(queryKeys.paxPrice('PAX'), { latest: 0 });
  await mount(createElement(WalletTabWithManageSheet));
  await until(() => tokenRows().length > 0 && tokenListText().includes('Paxeer'));
  await until(() => container.textContent?.includes('All 2 tokens hidden by filters') === true);
  expect(tokenListText()).not.toContain('Portfolio token');
  await openManageTokens();
  await act(async () => {
    toggle('Show UNIT0');
  });
  await act(async () => {
    toggle('Hide dust (<$1)');
  });
  expect(tokenListText()).toContain('Portfolio token 0');
  expect(tokenListText()).toContain('Portfolio token 1');
  expect(tokenRows()).toHaveLength(3);
}

async function pending_send_account_chain_hash_survive_restart_without_cross_account_delta() {
  await readySend();
  const sender = peer.wallet.address;
  const first = await submit(TOKEN_ADDRESSES[0], '1');
  const second = await submit(undefined, '2');
  await selectNetwork(VIRTUAL_CHAIN);
  const virtual = await submit(undefined, '3');
  expect(Object.keys(scopedPendingSendsRepository.read())).toHaveLength(3);
  const virtualKey = `${VIRTUAL_CHAIN}:${sender.toLowerCase()}:${virtual.hash.toLowerCase()}`;
  expect(scopedPendingSendsRepository.read()[virtualKey].event.chainId).toBe(
    Number(ethers.Transaction.from(peer.sent[2]).chainId)
  );
  await stop();
  await mount(createElement(ApplyProbe, { address: OTHER }));
  await until(() => !!latestPortfolio);
  expect(cached(OTHER).native_balance.balance_raw).toBe(ethers.parseEther('20').toString());
  expect(Object.keys(scopedPendingSendsRepository.read())).toHaveLength(3);
  await mount(createElement(ApplyProbe, { address: sender }));
  await until(
    () => !!latestPortfolio && latestPortfolio.address.toLowerCase() === sender.toLowerCase()
  );
  expect(cached().native_balance.balance_raw).toBe(ethers.parseEther('12').toString());
  expect(cached().token_holdings[0].balance_raw).toBe('7');
  await stop();
  await act(async () => {
    preferencesRepository.update((value) => ({ ...value, activeChainId: null }));
    announceRpcChanged();
  });
  await mount(createElement(ApplyProbe, { address: sender }));
  await until(() => cached().token_holdings[0].balance_raw === '6');
  expect(cached().native_balance.balance_raw).toBe(ethers.parseEther('10').toString());
  expect(scopedPendingSendsRepository.read()[virtualKey].reconcileAt).toBeNull();
  const records = scopedPendingSendsRepository.read();
  expect(
    Object.values(records)
      .map(({ event }) => event.txHash)
      .sort()
  ).toEqual([first.hash, second.hash, virtual.hash].sort());
  await stop();
  await mount(createElement(ApplyProbe, { address: sender }));
  expect(cached().token_holdings[0].balance_raw).toBe('6');
  expect(cached().native_balance.balance_raw).toBe(ethers.parseEther('10').toString());
}

async function pending_zero_decimals_real_signed_send_updates_raw_units_and_recovers() {
  await readySend();
  const transfer = await submit(TOKEN_ADDRESSES[0], '1');
  expect(codec.decodeFunctionData('transfer', ethers.Transaction.from(peer.sent[0]).data)[1]).toBe(
    1n
  );
  const records = scopedPendingSendsRepository.read();
  const recovery = Object.values(records)[0];
  expect(recovery.event).toMatchObject({
    sender: peer.wallet.address,
    chainId: ROOT_CHAIN,
    txHash: transfer.hash,
    decimals: 0,
    amount: '1',
  });
  expect(records[pendingSendKey(recovery.event)]).toEqual(recovery);
  await stop();
  await mount(createElement(ApplyProbe, { address: peer.wallet.address }));
  await until(() => cached().token_holdings[0].balance_raw === '6');
  expect(cached().token_holdings[0].balance).toBe('6');
  await stop();
  await mount(createElement(ApplyProbe, { address: peer.wallet.address }));
  expect(cached().token_holdings[0].balance_raw).toBe('6');
  // A new application cache is freshly fetched from the real indexer; a durable
  // applied entry must not subtract a second time after this colder restart.
  await stop();
  client.clear();
  client = queryClient();
  holdings[0] = tokenBalance(0, '0', '6');
  await mount(createElement(ApplyProbe, { address: peer.wallet.address }));
  await until(() => !!latestPortfolio);
  expect(cached().token_holdings[0].balance_raw).toBe('6');
  expect(Object.keys(scopedPendingSendsRepository.read())).toHaveLength(1);
}

async function pending_unknown_or_mismatched_precision_never_converts() {
  for (const decimals of [NaN, -1, 37, 1.5, 18]) {
    client.setQueryData(
      queryKeys.portfolio(peer.wallet.address),
      await fetchPortfolio(peer.wallet.address)
    );
    await readySend();
    await submit(TOKEN_ADDRESSES[0], '1');
    const portfolio = await fetchPortfolio(peer.wallet.address);
    // Exercise the actual cache boundary with unavailable or conflicting metadata.
    portfolio.token_holdings[0] = { ...portfolio.token_holdings[0], decimals };
    await stop();
    client.setQueryData(queryKeys.portfolio(peer.wallet.address), portfolio);
    await mount(createElement(ApplyProbe, { address: peer.wallet.address }));
    expect(cached().token_holdings[0].balance_raw).toBe('7');
    expect(
      Object.values(scopedPendingSendsRepository.read()).every(
        (entry) => entry.reconcileAt !== null
      )
    ).toBe(true);
    await stop();
  }
}

async function pending_reconcile_survives_loading_account_change_and_reopen() {
  await readySend();
  const sender = peer.wallet.address;
  await submit(TOKEN_ADDRESSES[0], '1');
  await stop();
  await mount(createElement(ApplyProbe, { address: sender }));
  await until(() => cached().token_holdings[0].balance_raw === '6');
  const due = Object.values(scopedPendingSendsRepository.read())[0].reconcileAt!;
  expect(blockUntil.current).toBe(due + 5_000);
  await mount(createElement(ApplyProbe, { address: sender, loading: true }));
  await mount(createElement(ApplyProbe, { address: sender, loading: false }));
  expect(cached().token_holdings[0].balance_raw).toBe('6');
  await mount(createElement(ApplyProbe, { address: OTHER }));
  await until(() => latestPortfolio?.address.toLowerCase() === OTHER.toLowerCase());
  expect(blockUntil.current).toBe(0);
  expect(Object.values(scopedPendingSendsRepository.read())[0].reconcileAt).toBe(due);
  await stop();
  await mount(createElement(ApplyProbe, { address: sender }));
  holdings[0] = tokenBalance(0, '0', '5');
  const before = requests.length;
  await advanceTo(due - 1);
  expect(Object.keys(scopedPendingSendsRepository.read())).toHaveLength(1);
  expect(cached().token_holdings[0].balance_raw).toBe('6');
  expect(requests).toHaveLength(before);
  await advanceTo(due);
  await until(() => Object.keys(scopedPendingSendsRepository.read()).length === 0);
  expect(cached().token_holdings[0].balance_raw).toBe('5');
  expect(cached(OTHER).native_balance.balance_raw).toBe(ethers.parseEther('20').toString());
  expect(blockUntil.current).toBe(0);
  expect(requests.slice(before).every((path) => path.includes(sender))).toBe(true);
  expect(requests.slice(before).filter((path) => path.endsWith('/token-balances'))).toHaveLength(2);
}

async function pending_failed_reconcile_remains_durable_and_retries() {
  await readySend();
  await submit(undefined, '1');
  await stop();
  await mount(createElement(ApplyProbe, { address: peer.wallet.address }));
  await until(() => cached().native_balance.balance_raw === ethers.parseEther('11').toString());
  const due = Object.values(scopedPendingSendsRepository.read())[0].reconcileAt!;
  failReads = true;
  await advanceTo(due);
  await until(() => Object.values(scopedPendingSendsRepository.read())[0]?.reconcileAt! > due);
  const retryAt = Object.values(scopedPendingSendsRepository.read())[0].reconcileAt!;
  expect(retryAt).toBe(due + RECONCILE_DELAY_MS);
  expect(cached().native_balance.balance_raw).toBe(ethers.parseEther('11').toString());
  expect(Object.keys(scopedPendingSendsRepository.read())).toHaveLength(1);
  failReads = false;
  balances.set(peer.wallet.address.toLowerCase(), ethers.parseEther('10').toString());
  await stop();
  await mount(createElement(ApplyProbe, { address: peer.wallet.address }));
  await advanceTo(retryAt - 1);
  expect(Object.keys(scopedPendingSendsRepository.read())).toHaveLength(1);
  expect(cached().native_balance.balance_raw).toBe(ethers.parseEther('11').toString());
  await advanceTo(retryAt);
  await until(() => Object.keys(scopedPendingSendsRepository.read()).length === 0);
  expect(cached().native_balance.balance_raw).toBe(ethers.parseEther('10').toString());
}

test(
  portfolio_zero_decimals_all_layouts_and_unknown_precision.name,
  portfolio_zero_decimals_all_layouts_and_unknown_precision
);
test(
  portfolio_filters_apply_to_cards_grid_and_small_portfolio_after_restart.name,
  portfolio_filters_apply_to_cards_grid_and_small_portfolio_after_restart
);
test(
  pending_send_account_chain_hash_survive_restart_without_cross_account_delta.name,
  pending_send_account_chain_hash_survive_restart_without_cross_account_delta
);
test(
  pending_zero_decimals_real_signed_send_updates_raw_units_and_recovers.name,
  pending_zero_decimals_real_signed_send_updates_raw_units_and_recovers
);
test(
  pending_unknown_or_mismatched_precision_never_converts.name,
  pending_unknown_or_mismatched_precision_never_converts
);
test(
  pending_reconcile_survives_loading_account_change_and_reopen.name,
  pending_reconcile_survives_loading_account_change_and_reopen
);
test(
  pending_failed_reconcile_remains_durable_and_retries.name,
  pending_failed_reconcile_remains_durable_and_retries
);

function prepareDesktopData() {
  client.setQueryData(queryKeys.portfolioChart(peer.wallet.address, '30d'), {
    source: 'portfolio',
    points: [],
  });
  client.setQueryData(['tokenDetailHistory', ROOT_CHAIN, peer.wallet.address.toLowerCase()], {
    transactions: [],
    transfers: [],
  });
}

async function home_empty_account_rows_receive_and_primary_action() {
  holdings = [];
  balances.set(peer.wallet.address.toLowerCase(), '0');
  client.setQueryData(queryKeys.paxPrice(), { latest: 2 });
  await readySend();
  prepareDesktopData();
  client.removeQueries({ queryKey: queryKeys.portfolio(peer.wallet.address) });
  let release: () => void = () => {};
  portfolioBarrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  document.documentElement.setAttribute('data-interface', 'desktop');
  const destinations: string[] = [];
  await mount(createElement(PortfolioWidget, { onNavigate: (route) => destinations.push(route) }));
  expect(
    container.querySelector('[data-role="home-action-send"]')?.hasAttribute('data-primary')
  ).toBe(true);
  release();
  portfolioBarrier = undefined;
  await until(
    () =>
      container.querySelector('[data-role="home-action-receive"]')?.hasAttribute('data-primary') ===
      true
  );
  expect(container.querySelectorAll('[data-primary]')).toHaveLength(1);
  const native = container.querySelector('tbody tr[data-token-id="pax"]')!;
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(native.textContent).toContain('$2.00');
  expect(native.textContent).toContain('$0.00');
  expect(container.textContent).not.toContain('No tokens yet');
  expect(
    container.querySelector('[data-role="home-action-send"]')?.hasAttribute('data-primary')
  ).toBe(false);
  await act(async () => {
    [...container.querySelectorAll('button')]
      .find(
        (button) => !button.hasAttribute('data-role') && button.textContent?.trim() === 'Receive'
      )!
      .click();
  });
  expect(destinations).toEqual(['receive']);
  await act(async () => document.documentElement.setAttribute('data-interface', 'phone'));
  await until(() => container.querySelector('li[data-token-id="pax"]') !== null);
  expect(container.querySelectorAll('li[data-token-id]')).toHaveLength(1);
  expect(container.querySelector('li[data-token-id="pax"]')?.textContent).toContain('0 PAX');
  expect(container.querySelector('li[data-token-id="pax"]')?.textContent).toContain('$2.00');
  expect(container.textContent).not.toContain('No tokens yet');
  expect(
    [...container.querySelectorAll('button')].some(
      (button) => !button.hasAttribute('data-role') && button.textContent?.trim() === 'Receive'
    )
  ).toBe(true);
  expect(container.textContent).toContain('Manage tokens');
  balances.set(peer.wallet.address.toLowerCase(), '1000000000000000000');
  await act(async () => {
    await client.invalidateQueries({ queryKey: queryKeys.portfolio(peer.wallet.address) });
  });
  await until(
    () =>
      container.querySelector('[data-role="home-action-send"]')?.hasAttribute('data-primary') ===
      true
  );
  expect(container.querySelectorAll('[data-primary]')).toHaveLength(1);
}

async function home_unpriced_holdings_stay_visible_with_dust_filter_and_exclusion_note() {
  holdings = [tokenBalance(0, '0', '7'), tokenBalance(1, '0', '1', '0.1')];
  holdings[0].token!.exchange_rate = null;
  portfolioFiltersRepository.update(() => ({ hideDust: true, hiddenTokens: [] }));
  client.setQueryData(queryKeys.paxPrice(), { latest: 2 });
  await readySend();
  await mount(createElement(PortfolioWidget, { onNavigate: () => {} }));
  await until(() => tokenListText().includes('Portfolio token 0'));
  expect(tokenListText()).not.toContain('Portfolio token 1');
  expect(container.textContent).toContain('Excludes 1 tokens without a price');
  expect(
    container.querySelector(
      `li[data-token-id="${TOKEN_ADDRESSES[0].toLowerCase()}"] [data-role="row-value"]`
    )?.textContent
  ).toBe('—');
}

async function home_balance_summary_error_does_not_mark_home_stale() {
  await readySend();
  failReads = true;
  await expect(
    client.fetchQuery({
      queryKey: queryKeys.balance(peer.wallet.address),
      queryFn: () => fetchBalance(peer.wallet.address),
    })
  ).rejects.toMatchObject({ status: 503 });
  failReads = false;
  client.setQueryData(queryKeys.paxPrice(), { latest: 2 });
  await mount(createElement(PortfolioWidget, { onNavigate: () => {} }));
  await until(() => tokenListText().includes('Portfolio token 0'));
  expect(client.getQueryState(queryKeys.balance(peer.wallet.address))?.status).toBe('error');
  expect(container.textContent).not.toContain('Balances could not refresh');
  expect(container.querySelector('[data-region="total"] [data-role="total"]')?.textContent).toBe(
    '$94.00'
  );
}

async function home_price_error_preserves_native_balance_and_retry_restores_value() {
  holdings = [];
  await readySend();
  priceStatus = 503;
  await mount(createElement(PortfolioWidget, { onNavigate: () => {} }));
  await until(() => container.textContent?.includes('Price unavailable') === true);
  const native = () => container.querySelector('li[data-token-id="pax"]')!;
  expect(native().textContent).toContain('12 PAX');
  expect(native().querySelector('[data-role="row-value"]')?.textContent).toBe('—');
  expect(container.querySelector('[data-region="total"] [data-role="total"]')?.textContent).toBe(
    '—'
  );
  expect(container.textContent).not.toContain('$0.00');
  priceStatus = 200;
  await act(async () => {
    [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'Try again')!
      .click();
  });
  await until(() => native().querySelector('[data-role="row-value"]')?.textContent === '$24.00');
  expect(container.querySelector('[data-region="total"] [data-role="total"]')?.textContent).toBe(
    '$24.00'
  );
}

async function home_bridge_action_opens_bridge_page() {
  const pages: string[] = [];
  client.setQueryData(queryKeys.paxPrice(), { latest: 2 });
  await readySend();
  await mount(
    createElement(PortfolioWidget, { onNavigate: () => {}, onOpenPage: (path) => pages.push(path) })
  );
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-role="home-action-bridge"]')!.click()
  );
  expect(pages).toEqual(['/wallet/surfaces/bridge/']);
}

test(
  home_empty_account_rows_receive_and_primary_action.name,
  home_empty_account_rows_receive_and_primary_action
);
test(
  home_unpriced_holdings_stay_visible_with_dust_filter_and_exclusion_note.name,
  home_unpriced_holdings_stay_visible_with_dust_filter_and_exclusion_note
);
test(
  home_balance_summary_error_does_not_mark_home_stale.name,
  home_balance_summary_error_does_not_mark_home_stale
);
test(
  home_price_error_preserves_native_balance_and_retry_restores_value.name,
  home_price_error_preserves_native_balance_and_retry_restores_value
);
test(home_bridge_action_opens_bridge_page.name, home_bridge_action_opens_bridge_page);

async function home_price_pending_keeps_total_and_native_value_loading() {
  holdings = [];
  await readySend();
  let release: () => void = () => {};
  priceBarrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  await mount(createElement(PortfolioWidget, { onNavigate: () => {} }));
  await until(() => !!container.querySelector('li[data-token-id="pax"]'));
  expect(container.querySelector('[data-region="total"] h1')).toBeNull();
  expect(container.querySelector('[data-region="total"] .animate-pulse')).not.toBeNull();
  expect(
    container.querySelector('li[data-token-id="pax"] [data-region-state="loading"]')
  ).not.toBeNull();
  expect(container.textContent).not.toContain('$0.00');
  release();
  priceBarrier = undefined;
  await until(
    () =>
      container.querySelector('[data-region="total"] [data-role="total"]')?.textContent === '$24.00'
  );
}

async function home_unknown_precision_is_excluded_from_total() {
  holdings = [tokenBalance(0, '0', '1000000000000000000', '2')];
  holdings[0].token!.decimals = null;
  client.setQueryData(queryKeys.paxPrice(), { latest: 2 });
  await readySend();
  await mount(createElement(PortfolioWidget, { onNavigate: () => {} }));
  await until(() => tokenListText().includes('Amount unavailable'));
  expect(tokenListText()).not.toContain('1000000000000000000');
  expect(container.querySelector('[data-region="total"] [data-role="total"]')?.textContent).toBe(
    '$24.00'
  );
  expect(container.textContent).toContain('Excludes 1 tokens with unknown precision');
}

test(
  home_price_pending_keeps_total_and_native_value_loading.name,
  home_price_pending_keeps_total_and_native_value_loading
);
test(
  home_unknown_precision_is_excluded_from_total.name,
  home_unknown_precision_is_excluded_from_total
);
