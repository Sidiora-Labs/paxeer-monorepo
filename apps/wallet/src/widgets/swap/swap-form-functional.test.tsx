// @vitest-environment jsdom
import { createServer, type Server, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { webcrypto } from 'node:crypto';
import { BroadcastChannel } from 'node:worker_threads';
import { act, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ethers } from 'ethers';
import { MotionConfig } from 'framer-motion';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { createSwapEvm } from '@/lib/swap/evm-22-33-121.fixture';
import { CONTRACTS, TOKENS, quoteBuy } from '@/lib/swap/sdk';
import { SWAP_TOKENS, getSwapQuotes, setSwapNetwork, type SwapToken } from '@/lib/swap';
import { fetchPortfolio } from '@/lib/api';
import { buildSwap } from '@/lib/swap/build';
import { fetchLaunchpadTokens } from '@/lib/swap';
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { queryKeys } from '@/lib/queries';
import { getWalletQueryScope } from '@/lib/queries/scope';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { en } from '@/lib/locale/messages';
import { Button } from '@/components/ui';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShell } from '@/widgets/shell/useShell';
import type { ShellApi } from '@/widgets/shell/context';
import { SwapForm } from './SwapForm';
import { SwapChartPanel } from './SwapChartPanel';
import { SwapSlippageSheet } from './SwapSlippageSheet';
import { TokenChooserSheet, filterTokens } from './TokenChooserSheet';
import { useHeldTokenCatalogue } from './useHeldTokens';
import { useOutputTokenCatalogue } from './useOutputTokens';
import {
  useSwapQuotes,
  type UseSwapQuotesOptions,
  type UseSwapQuotesResult,
} from './useSwapQuotes';
import {
  SwapWidget,
  SwapAmountShortcuts,
  swapWalletEntry,
  swapSpendableBalance,
  swapFeesShort,
  estimateSwapFeeReserve,
  useSwapHold,
  useConfirmedSwapRefresh,
} from './SwapWidget';
import {
  swapButtonState,
  NO_ROUTE_MESSAGE,
  SWAP_FORM_WORDS,
  type SwapButtonInputs,
} from './swapButtonState';

vi.hoisted(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let evm: Awaited<ReturnType<typeof createSwapEvm>>;
let markets: Awaited<ReturnType<typeof evm.markets>>;
let rpc: ethers.JsonRpcProvider;
let server: Server;
let baseUrl: string;
let client: QueryClient;
let root: Root;
let host: HTMLDivElement;
let store: ReturnType<typeof createMemoryStore>;
let options: UseSwapQuotesOptions;
let quotes: UseSwapQuotesResult;
let held: ReturnType<typeof useHeldTokenCatalogue>;
let output: ReturnType<typeof useOutputTokenCatalogue>;
let wallet: WalletContextValue;
let shell: ShellApi;
let payOnlyNative = false;
let portfolioUnavailable = false;
let catalogueUnavailable = false;
let candlesUnavailable = false;
let emptyCandles = false;
let quoteUnavailable = false;
let delayQuotes = false;
let delayPortfolio = false;
let catalogueRequests = 0;
let quoteRequests = 0;
let heldResponses: Array<() => void> = [];
let unexpected: string[] = [];
let samples: { time: number; price: number }[] = [];
const nativeFetch = globalThis.fetch;
const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
const channelDescriptor = Object.getOwnPropertyDescriptor(window, 'BroadcastChannel');
const buttonInputs: SwapButtonInputs = {
  networkReady: true,
  online: true,
  hasAccount: true,
  intentOpen: false,
  amount: '1',
  unsupported: false,
  quoting: false,
  hasQuote: true,
  quoteError: '',
  overBalance: false,
  balanceLoading: false,
  feesShort: false,
  priceImpact: 0,
  paySymbol: 'PAX',
};

function send(response: ServerResponse, value: unknown, status = 200) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
}

async function tokenRecord(index: number) {
  const market = markets.markets[index];
  return {
    address_hash: market.token.address,
    name: await market.contract.name(),
    symbol: await market.contract.symbol(),
    decimals: String(await market.contract.decimals()),
    type: 'ERC-20',
    holders_count: '1',
    exchange_rate: null,
    icon_url: null,
    total_supply: String(await market.contract.totalSupply()),
    circulating_market_cap: null,
  };
}

beforeAll(async () => {
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  Object.defineProperty(window, 'BroadcastChannel', {
    configurable: true,
    value: BroadcastChannel,
  });
  evm = await createSwapEvm();
  markets = await evm.markets();
  for (let index = 0; index < 3; index++) {
    const amount = ethers.parseUnits('1', 6);
    const value = await quoteBuy(markets.markets[0].pool, amount, evm.provider);
    const block = await evm.provider.getBlock('latest');
    samples.push({
      time: (block!.timestamp + index) * 1000,
      price: Number(amount) / Number(value.amountOut),
    });
    await markets.send(
      markets.router,
      'buy',
      markets.markets[0].pool,
      amount,
      0,
      ethers.MaxUint256
    );
  }
  server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url!, 'http://localhost');
      const path = url.pathname.replace(/\/+$/, '');
      if (request.method === 'POST') {
        let body = '';
        for await (const chunk of request) body += chunk;
        const payload = JSON.parse(body);
        const entries = Array.isArray(payload) ? payload : [payload];
        const isQuote = entries.some(
          (entry: { method: string; params?: { to?: string }[] }) =>
            entry.method === 'eth_call' &&
            entry.params?.[0]?.to?.toLowerCase() === CONTRACTS.Quoter.toLowerCase()
        );
        if (isQuote) quoteRequests++;
        const replies: Array<
          | { jsonrpc: '2.0'; id: unknown; result: unknown }
          | { jsonrpc: '2.0'; id: unknown; error: { code: number; message: string } }
        > = [];
        for (const entry of entries) {
          try {
            if (quoteUnavailable && isQuote) throw new Error('Price connection unavailable');
            replies.push({ jsonrpc: '2.0', id: entry.id, result: await evm.request(entry) });
          } catch (error) {
            replies.push({
              jsonrpc: '2.0',
              id: entry.id,
              error: {
                code: -32000,
                message: error instanceof Error ? error.message : 'Contract read refused',
              },
            });
          }
        }
        const reply = () => send(response, Array.isArray(payload) ? replies : replies[0]);
        if (isQuote && delayQuotes) heldResponses.push(reply);
        else reply();
        return;
      }
      if (url.searchParams.has('chain_id')) {
        for (const [key, value] of Object.entries(
          walletReadResponseHeaders(parseWalletReadRequest(url))
        ))
          response.setHeader(key, value);
      }
      if (path.endsWith('/history') && path.includes('/candl')) {
        if (candlesUnavailable) return send(response, { error: 'History unavailable' }, 503);
        const points = emptyCandles ? [] : samples;
        return send(response, {
          s: points.length ? 'ok' : 'no_data',
          t: points.map((point) => point.time / 1000),
          o: points.map((point) => point.price),
          h: points.map((point) => point.price),
          l: points.map((point) => point.price),
          c: points.map((point) => point.price),
          v: points.map(() => 1),
        });
      }
      if (path.endsWith('/tokens')) {
        catalogueRequests++;
        if (catalogueUnavailable) return send(response, { error: 'Token list unavailable' }, 503);
        return send(response, {
          items: await Promise.all([tokenRecord(0), tokenRecord(1)]),
          next_page_params: null,
        });
      }
      if (path.endsWith('/token-balances')) {
        if (portfolioUnavailable) return send(response, { error: 'Portfolio unavailable' }, 503);
        const account = path.split('/').at(-2)!;
        const holdings = payOnlyNative
          ? []
          : await Promise.all(
              markets.markets.map(async (market, index) => ({
                value: String(await market.contract.balanceOf(account)),
                token: await tokenRecord(index),
                token_id: null,
                token_instance: null,
              }))
            );
        const reply = () => send(response, holdings);
        if (delayPortfolio) heldResponses.push(reply);
        else reply();
        return;
      }
      if (path.endsWith('/counters'))
        return send(response, { transactions_count: '0', token_transfers_count: '0' });
      if (path.includes('/addresses/')) {
        const account = path.split('/').at(-1)!;
        return send(response, {
          coin_balance: String(await evm.provider.getBalance(account)),
          exchange_rate: null,
        });
      }
      if (path.includes('/api/v2/tokens/')) {
        const index = markets.markets.findIndex((market) =>
          path.endsWith(market.token.address.toLowerCase())
        );
        if (index < 0) return send(response, {}, 404);
        return send(response, await tokenRecord(index));
      }
      if (path.includes('/metadata/')) {
        const market = markets.markets.find((item) =>
          path.toLowerCase().includes(item.token.address.toLowerCase())
        );
        return send(
          response,
          market
            ? { token_address: market.token.address, pool_address: market.pool, ...market.token }
            : {}
        );
      }
      if (path.endsWith('/metadata')) return send(response, {});
      if (path.includes('/pax/price'))
        return send(response, { price: 1, timestamp: new Date().toISOString() });
      unexpected.push(url.pathname);
      send(response, {}, 404);
    } catch (error) {
      unexpected.push(String(error));
      send(response, {}, 500);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('HTTP listener missing');
  baseUrl = `http://127.0.0.1:${address.port}`;
  globalThis.fetch = (input, init) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      window.location.origin
    );
    const target =
      url.origin === window.location.origin
        ? new URL(`${url.pathname}${url.search}`, baseUrl)
        : url;
    return nativeFetch(input instanceof Request ? new Request(target, input) : target, init);
  };
  rpc = new ethers.JsonRpcProvider(baseUrl, 125, {
    staticNetwork: true,
    batchMaxCount: 1,
    cacheTimeout: -1,
  });
}, 180_000);

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/wallet/?screen=swap');
  document.documentElement.setAttribute('data-interface', 'desktop');
  document.documentElement.setAttribute('data-input', 'keyboard');
  setSwapNetwork({
    chainId: 125,
    endpoint: baseUrl,
    provider: rpc,
    indexerUrl: `${baseUrl}/wallet/api/wallet`,
    metadataUrl: `${baseUrl}/metadata`,
  });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  store = createMemoryStore();
  options = {
    fromToken: markets.markets[0].token,
    toToken: markets.markets[1].token,
    fromAmount: '1',
    slippageBps: 150,
    recipient: evm.owner,
    debounceMs: 0,
  };
  payOnlyNative =
    portfolioUnavailable =
    catalogueUnavailable =
    candlesUnavailable =
    emptyCandles =
    quoteUnavailable =
    delayQuotes =
    delayPortfolio =
      false;
  catalogueRequests = quoteRequests = 0;
  heldResponses = [];
  unexpected = [];
});

afterEach(async () => {
  delayQuotes = delayPortfolio = false;
  for (const reply of heldResponses.splice(0)) reply();
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  document.documentElement.removeAttribute('data-interface');
  document.documentElement.removeAttribute('data-input');
  expect(unexpected).toEqual([]);
});

afterAll(async () => {
  globalThis.fetch = nativeFetch;
  if (cryptoDescriptor) Object.defineProperty(globalThis, 'crypto', cryptoDescriptor);
  if (channelDescriptor) Object.defineProperty(window, 'BroadcastChannel', channelDescriptor);
  else Reflect.deleteProperty(window, 'BroadcastChannel');
  rpc?.destroy();
  evm?.provider.destroy();
  server?.closeAllConnections();
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.unstubAllGlobals();
});

function WalletProbe() {
  const value = useWallet();
  useLayoutEffect(() => {
    wallet = value;
  });
  return null;
}

async function mount(children: ReactNode) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <LocaleProvider>
          <WalletProvider config={null} identity={null} local={{ store }} localReadProvider={rpc}>
            <MotionConfig reducedMotion="always">
              <WalletProbe />
              {children}
            </MotionConfig>
          </WalletProvider>
        </LocaleProvider>
      </QueryClientProvider>
    )
  );
}

async function until(assertion: () => void, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (true) {
    try {
      assertion();
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }
}

function QuoteForm() {
  quotes = useSwapQuotes(options);
  const [amount, setAmount] = useState(options.fromAmount);
  const [picked, setPicked] = useState('');
  const [amountFocused, setAmountFocused] = useState(false);
  const [chipsFocused, setChipsFocused] = useState(false);
  return (
    <>
      <SwapForm
        quotes={quotes}
        fromToken={options.fromToken}
        toToken={options.toToken}
        fromAmount={amount}
        slippageBps={150}
        onFromTokenChange={(token) => setPicked(token.symbol)}
        onToTokenChange={(token) => setPicked(token.symbol)}
        onFromAmountChange={setAmount}
        onChooseToken={setPicked}
        onFlip={() => setPicked('flipped')}
        onInfo={setPicked}
        onSlippage={() => setPicked('slippage')}
        onToggleRate={() => setPicked('inverted')}
        onAmountFocusChange={setAmountFocused}
        amountShortcuts={
          <SwapAmountShortcuts
            desktop={false}
            editing={amountFocused || chipsFocused}
            nativeMaxDisabled={false}
            onFill={(share) => setAmount(share === 'max' ? '1' : String(share / 100))}
            onClear={() => setAmount('')}
            onFocusChange={setChipsFocused}
          />
        }
      />
      <Button onClick={() => setPicked('review')}>Review</Button>
      <output>{picked}</output>
    </>
  );
}

function CatalogueChooser({ side }: { side: 'pay' | 'receive' }) {
  held = useHeldTokenCatalogue(evm.owner);
  output = useOutputTokenCatalogue(side === 'receive');
  return (
    <TokenChooserSheet
      open
      side={side}
      tokens={side === 'pay' ? held.data : output.data}
      loading={side === 'pay' ? held.isPending && held.isFetching : output.isPending}
      error={side === 'pay' ? held.error : output.error}
      selected={SWAP_TOKENS[0]}
      account={evm.owner}
      online
      onPick={(token) => {
        options = { ...options, fromToken: token };
      }}
      onRetry={() => {
        void (side === 'pay' ? held.refetch() : output.refetch());
      }}
      onClose={() => root.render(null)}
    />
  );
}

async function wallet_entry_states_have_a_prompt_or_retry() {
  expect(swapWalletEntry('loading', null, false)).toBe('loading');
  expect(swapWalletEntry('locked', null, false)).toBe('locked');
  expect(swapWalletEntry('signed-out', null, false)).toBe('signed-out');
  expect(swapWalletEntry('connecting', null, false)).toBe('signed-out');
  expect(swapWalletEntry('ready', 'Connection unavailable', true)).toBe('unavailable');
  expect(swapWalletEntry('ready', null, false)).toBe('unavailable');
  expect(swapWalletEntry('ready', null, true)).toBe('ready');
  await mount(
    <ShellProvider>
      <SwapWidget />
    </ShellProvider>
  );
  await until(() => expect(wallet.status).toBe('signed-out'));
  expect(document.querySelector('button.pax-wallet-choice')).not.toBeNull();
  expect(document.getElementById('pax-swap-amount')).toBeNull();
}

async function locked_wallet_shows_the_existing_unlock_prompt() {
  await mount(null);
  await until(() => expect(wallet.status).toBe('signed-out'));
  const phrase = await wallet.generateLocalPhrase(12);
  await act(async () => wallet.createLocalWallet(phrase, '593827'));
  await until(() => expect(wallet.status).toBe('ready'));
  expect(wallet.localState.locked).toBe(false);
  await act(async () => wallet.lockLocal());
  await mount(
    <ShellProvider>
      <SwapWidget />
    </ShellProvider>
  );
  await until(() => expect(wallet.status).toBe('locked'));
  expect(wallet.localState.locked).toBe(true);
  expect(wallet.wallet).toBeNull();
  expect(document.querySelector('[data-view="lock"]')).not.toBeNull();
  expect(document.getElementById('pax-swap-amount')).toBeNull();
}

async function swap_keyboard_order_follows_the_form_without_interception() {
  await mount(<QuoteForm />);
  await until(() => expect(quotes.bestQuote).not.toBeNull());
  const controls = [...host.querySelectorAll<HTMLElement>('button:not([disabled]),input,summary')];
  const names = controls.map(
    (control) => control.getAttribute('aria-label') ?? control.textContent
  );
  expect(names.slice(0, 8)).toEqual([
    en.swap.selectPayToken,
    en.swap.amountToPay,
    '25%',
    '50%',
    en.swap.max,
    en.swap.clear,
    en.swap.flip,
    en.swap.selectReceiveToken,
  ]);
  expect(names).toContain(en.swap.invertRate);
  expect(names).toContain(en.swap.aboutFee);
  expect(names.at(-1)).toBe('Review');
  for (const control of controls) {
    await act(async () => control.focus());
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    control.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(control);
  }
  await act(async () => controls[2].click());
  expect((host.querySelector('#pax-swap-amount') as HTMLInputElement).value).toBe('0.25');
  expect(controls[2].className).toContain('focus');
}

async function amount_shortcuts_keep_their_nodes_and_phone_layout_box() {
  await mount(<QuoteForm />);
  await until(() => expect(quotes.bestQuote).not.toBeNull());
  const row = host.querySelector('[aria-label="' + en.swap.amountShortcuts + '"]')!;
  const amount = host.querySelector<HTMLInputElement>('#pax-swap-amount')!;
  expect(row.className).toContain('invisible');
  await act(async () => amount.focus());
  expect(row.className).not.toContain('invisible');
  const max = [...row.querySelectorAll('button')].find(
    (button) => button.textContent === en.swap.max
  )!;
  await act(async () => {
    amount.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: max }));
  });
  expect(row.className).not.toContain('invisible');
  await act(async () => max.focus());
  expect(row.className).not.toContain('invisible');
  expect(document.activeElement).toBe(max);
  await act(async () =>
    host.querySelector<HTMLElement>('[aria-label="' + en.swap.selectReceiveToken + '"]')!.focus()
  );
  expect(row.className).toContain('invisible');
  expect(host.querySelector('[aria-label="' + en.swap.amountShortcuts + '"]')).toBe(row);
  expect(row.querySelectorAll('button')).toHaveLength(4);
}

async function refreshing_keeps_the_quote_and_review_until_the_reply() {
  await mount(<QuoteForm />);
  await until(() => expect(quotes.bestQuote).not.toBeNull());
  const refresh = host.querySelector<HTMLButtonElement>(
    '[aria-label="' + en.swap.refreshQuote + '"]'
  );
  expect(refresh).not.toBeNull();
  const previous = quotes.bestQuote;
  const requests = quoteRequests;
  delayQuotes = true;
  await until(() => expect(quoteRequests).toBeGreaterThan(requests), 35_000);
  expect(quotes.status).toBe('refreshing');
  expect(quotes.quoting).toBe(false);
  expect(quotes.bestQuote).toBe(previous);
  expect(host.textContent).toContain(SWAP_FORM_WORDS.updating);
  expect(host.querySelector('[aria-label="' + en.swap.refreshQuote + '"]')).toBe(refresh);
  expect(refresh?.disabled).toBe(true);
  expect(host.querySelector('[aria-label="' + en.swap.invertRate + '"]')).not.toBeNull();
  expect(
    swapButtonState({ ...buttonInputs, quoting: quotes.quoting, hasQuote: !!quotes.bestQuote }).kind
  ).toBe('review');
  delayQuotes = false;
  await act(async () => {
    for (const reply of heldResponses.splice(0)) reply();
  });
  await until(() => expect(quotes.status).toBe('ready'));
  expect(host.querySelector('[aria-label="' + en.swap.refreshQuote + '"]')).toBe(refresh);
  expect(refresh?.disabled).toBe(false);
  expect(quotes.bestQuote).not.toBe(previous);
}

async function quote_failures_are_retryable_and_distinct_from_empty_routes() {
  quoteUnavailable = true;
  await mount(<QuoteForm />);
  await until(() => expect(quotes.status).toBe('error'));
  expect(quotes.quoteError).toBe(SWAP_FORM_WORDS.quoteFailed);
  expect(host.textContent).toContain(SWAP_FORM_WORDS.quoteFailed);
  expect(host.textContent).not.toContain('Price connection unavailable');
  expect(
    swapButtonState({ ...buttonInputs, hasQuote: false, quoteError: quotes.quoteError })
  ).toMatchObject({ kind: 'quote-unavailable', label: 'Quote unavailable', disabled: true });
  quoteUnavailable = false;
  const retry = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === en.common.retry
  )!;
  await act(async () => retry.click());
  await until(() => expect(quotes.status).toBe('ready'));
  options = { ...options, fromToken: SWAP_TOKENS[0] };
  await mount(<QuoteForm />);
  await until(() => expect(quotes.quoteError).toBe(NO_ROUTE_MESSAGE));
  expect(
    swapButtonState({ ...buttonInputs, hasQuote: false, quoteError: quotes.quoteError }).label
  ).toBe('No route for this pair');
  expect(swapButtonState({ ...buttonInputs, unsupported: true }).label).toBe(
    'Token not supported for swaps'
  );
}

async function changing_inputs_discards_a_refresh_reply() {
  await mount(<QuoteForm />);
  await until(() => expect(quotes.bestQuote).not.toBeNull());
  delayQuotes = true;
  await act(async () => quotes.refresh());
  await until(() => expect(heldResponses.length).toBeGreaterThan(0));
  options = { ...options, fromAmount: '' };
  await mount(<QuoteForm />);
  expect(quotes.bestQuote).toBeNull();
  delayQuotes = false;
  await act(async () => {
    for (const reply of heldResponses.splice(0)) reply();
  });
  expect(quotes.status).toBe('idle');
  expect(quotes.bestQuote).toBeNull();
}

async function native_max_reserves_the_estimated_network_fees() {
  const quote = (
    await getSwapQuotes({
      tokenIn: options.fromToken,
      tokenOut: options.toToken,
      amountIn: '1000000',
      slippageBps: 150,
      recipient: evm.owner,
    })
  )[0];
  expect(quote).toBeDefined();
  const reserve = await estimateSwapFeeReserve(quote, 150, evm.owner);
  expect(reserve).toBeGreaterThan(0n);
  const build = await buildSwap(
    quote,
    {
      tokenIn: quote.tokenIn,
      tokenOut: quote.tokenOut,
      amountIn: quote.amountIn,
      slippageBps: 150,
      recipient: evm.owner,
    },
    evm.owner
  );
  const fee = await rpc.getFeeData();
  const gas = await Promise.all(
    build.transactions.map(({ transaction }) =>
      rpc.estimateGas({ ...transaction, from: evm.owner })
    )
  );
  const cost =
    gas.reduce((total, value) => total + value, 0n) * (fee.maxFeePerGas ?? fee.gasPrice!);
  expect(reserve).toBe((cost * 120n + 99n) / 100n);
  const balance = await evm.provider.getBalance(evm.owner);
  const max = swapSpendableBalance(balance, reserve, true);
  expect(balance - max).toBe(reserve);
  expect(swapFeesShort(balance, max, reserve, true)).toBe(false);
  expect(swapFeesShort(balance, max + 1n, reserve, true)).toBe(true);
  expect(swapSpendableBalance(reserve - 1n, reserve, true)).toBe(0n);
  expect(swapSpendableBalance(balance, reserve, false)).toBe(balance);
  expect(swapFeesShort(reserve - 1n, 0n, reserve, false)).toBe(true);
  expect(swapButtonState({ ...buttonInputs, feesShort: true }).label).toBe(
    'Not enough PAX for fees'
  );
}

async function confirmed_swaps_invalidate_the_account_reads_once() {
  const portfolio = await fetchPortfolio(evm.owner);
  const scope = getWalletQueryScope();
  const keys = [
    queryKeys.portfolio(evm.owner),
    queryKeys.balance(evm.owner),
    queryKeys.holdings(evm.owner),
    queryKeys.txHistory(evm.owner),
    queryKeys.txHistory(evm.owner, 100),
    queryKeys.transfers(evm.owner),
    ['tokenDetailHistory', 125, evm.owner.toLowerCase()],
  ];
  for (const key of keys) client.setQueryData(key, portfolio);
  const other = queryKeys.portfolio(ethers.ZeroAddress);
  client.setQueryData(other, portfolio);
  let confirmed = false;
  function Refresh() {
    useConfirmedSwapRefresh(confirmed, evm.owner);
    return null;
  }
  await mount(<Refresh />);
  expect(client.getQueryState(keys[0])?.isInvalidated).toBe(false);
  confirmed = true;
  await mount(<Refresh />);
  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  client.setQueryData(keys[0], portfolio);
  await mount(<Refresh />);
  expect(client.getQueryState(keys[0])?.isInvalidated).toBe(false);
  expect(scope).toBe(getWalletQueryScope());
}

async function swap_hold_stays_taken_while_the_shell_changes() {
  let signing = true;
  const observations: string[][] = [];
  function Signing() {
    useSwapHold(signing);
    shell = useShell();
    useLayoutEffect(() => {
      observations.push([...shell.holds]);
    });
    return null;
  }
  await mount(
    <ShellProvider>
      <Signing />
    </ShellProvider>
  );
  await until(() => expect(shell.holds).toEqual(['swap']));
  const heldAt = observations.findIndex((value) => value.includes('swap'));
  await act(async () => shell.setTabBarHidden('amount', true));
  await mount(
    <ShellProvider>
      <Signing />
    </ShellProvider>
  );
  expect(shell.holds).toEqual(['swap']);
  expect(
    observations
      .slice(heldAt)
      .every((value) => value.filter((item) => item === 'swap').length === 1)
  ).toBe(true);
  signing = false;
  await mount(
    <ShellProvider>
      <Signing />
    </ShellProvider>
  );
  expect(shell.holds).toEqual([]);
}

async function receive_catalogue_fetches_beside_cached_launchpad_tokens() {
  const inventory = await fetchLaunchpadTokens();
  expect(inventory.discovery.complete).toBe(true);
  const before = catalogueRequests;
  await mount(<CatalogueChooser side="receive" />);
  await until(() => expect(catalogueRequests).toBeGreaterThan(before));
  await until(() => expect(output.isFetching).toBe(false));
  expect(
    output.data.some(
      (token) => token.address.toLowerCase() === markets.markets[0].token.address.toLowerCase()
    )
  ).toBe(true);
  for (const builtIn of SWAP_TOKENS)
    expect(output.data.some((token) => token.address === builtIn.address)).toBe(true);
}

async function receive_catalogue_retains_builtins_and_retry_on_failure() {
  catalogueUnavailable = true;
  await mount(<CatalogueChooser side="receive" />);
  await until(() => expect(output.error).not.toBeNull());
  expect(document.body.textContent).toContain(SWAP_FORM_WORDS.moreTokensFailed);
  for (const token of SWAP_TOKENS)
    expect(output.data.some((entry) => entry.address === token.address)).toBe(true);
  expect(
    document.querySelector('[role="group"][aria-label="' + en.swap.popularTokens + '"]')
  ).not.toBeNull();
  catalogueUnavailable = false;
  await act(async () => {
    void output.refetch();
  });
  await until(() => expect(output.error).toBeNull());
}

async function pay_chooser_shows_four_loading_rows_then_only_held_tokens() {
  delayPortfolio = true;
  await mount(<CatalogueChooser side="pay" />);
  await until(() => expect(heldResponses.length).toBeGreaterThan(0));
  const loading = document.querySelector(
    '[role="status"][aria-label="' + en.swap.loadingTokens + '"]'
  );
  expect(loading?.children.length).toBe(4);
  expect(document.querySelector('[aria-label="' + en.swap.popularTokens + '"]')).toBeNull();
  delayPortfolio = false;
  await act(async () => {
    for (const reply of heldResponses.splice(0)) reply();
  });
  await until(() => expect(held.isPending).toBe(false));
  expect(held.data.map((token) => token.symbol)).toEqual(['PAX', 'FIRST', 'SECOND']);
  const heldPortfolio = await fetchPortfolio(evm.owner);
  expect(heldPortfolio.token_holdings.every((token) => BigInt(token.balance_raw) > 0n)).toBe(true);
  payOnlyNative = true;
  const nativeOnly = await fetchPortfolio(evm.owner);
  await act(async () => {
    client.setQueryData(queryKeys.portfolio(evm.owner), nativeOnly);
  });
  await until(() => expect(held.data.map((token) => token.symbol)).toEqual(['PAX']));
  expect(document.body.textContent).not.toContain('USDC');
}

async function pay_chooser_keeps_native_pax_and_offers_retry_when_unavailable() {
  portfolioUnavailable = true;
  await mount(<CatalogueChooser side="pay" />);
  await until(() => expect(held.error).not.toBeNull());
  expect(held.data.map((token) => token.symbol)).toEqual(['PAX']);
  expect(document.body.textContent).toContain(SWAP_FORM_WORDS.heldTokensFailed);
  expect(document.body.textContent).not.toContain('Portfolio unavailable');
  portfolioUnavailable = false;
  await act(async () => {
    void held.refetch();
  });
  await until(() => expect(held.isSuccess).toBe(true));
  expect(held.error).toBeNull();
  expect(held.data.length).toBe(3);
}

async function unknown_address_search_offers_the_supported_search_hint() {
  await mount(<CatalogueChooser side="pay" />);
  await until(() => expect(held.isPending).toBe(false));
  const field = document.querySelector<HTMLInputElement>('#pax-swap-token-search')!;
  expect(field.placeholder).toBe(SWAP_FORM_WORDS.search);
  const unknown = await markets.ordinary.getAddress();
  expect(filterTokens(held.data, unknown)).toEqual([]);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, unknown);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await until(() => expect(document.body.textContent).toContain(en.swap.noTokens));
  expect(document.body.textContent).toContain(SWAP_FORM_WORDS.search);
  expect(document.body.textContent).not.toContain(en.swap.noTokensHint);
}

async function receive_chart_draws_market_candles_and_supports_retry_and_ranges() {
  await mount(<SwapChartPanel token={markets.markets[0].token} />);
  await until(() => expect(host.querySelector('[data-role="chart-line"]')).not.toBeNull());
  expect(host.querySelector('[data-role="token-price"]')?.textContent).not.toBe('—');
  expect(host.querySelector('[data-role="token-change"]')).not.toBeNull();
  const ranges = [...host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')];
  expect(ranges.map((button) => button.textContent)).toEqual(['1D', '1W', '1M', '1Y']);
  candlesUnavailable = true;
  await act(async () => ranges[1].click());
  await until(() => expect(host.textContent).toContain(en.portfolio.chartFailed));
  candlesUnavailable = false;
  const retry = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === en.portfolio.tryAgain
  )!;
  await act(async () => retry.click());
  await until(() => expect(host.querySelector('[data-role="chart-line"]')).not.toBeNull());
  emptyCandles = true;
  await act(async () => ranges[2].click());
  await until(() => expect(host.textContent).toContain(en.swap.chartUnavailable));
  expect(host.querySelector('[data-role="chart-line"]')).toBeNull();
}

async function slippage_validation_is_linked_to_its_field() {
  let selected = 150;
  function Slippage() {
    const [open, setOpen] = useState(true);
    return (
      <SwapSlippageSheet
        open={open}
        slippageBps={selected}
        onConfirm={(bps) => {
          selected = bps;
        }}
        onClose={() => setOpen(false)}
      />
    );
  }
  await mount(<Slippage />);
  const field = document.querySelector<HTMLInputElement>('#pax-swap-slippage-custom')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '50');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(field.getAttribute('aria-describedby')).toBe('pax-swap-slippage-error');
  expect(document.getElementById('pax-swap-slippage-error')?.textContent).toBe('Enter 0.01% to 49.99%');
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === en.common.confirm
  )!;
  expect(confirm.disabled).toBe(true);
  expect(selected).toBe(150);
}

for (const scenario of [
  wallet_entry_states_have_a_prompt_or_retry,
  locked_wallet_shows_the_existing_unlock_prompt,
  swap_keyboard_order_follows_the_form_without_interception,
  amount_shortcuts_keep_their_nodes_and_phone_layout_box,
  refreshing_keeps_the_quote_and_review_until_the_reply,
  quote_failures_are_retryable_and_distinct_from_empty_routes,
  changing_inputs_discards_a_refresh_reply,
  native_max_reserves_the_estimated_network_fees,
  confirmed_swaps_invalidate_the_account_reads_once,
  swap_hold_stays_taken_while_the_shell_changes,
  receive_catalogue_fetches_beside_cached_launchpad_tokens,
  receive_catalogue_retains_builtins_and_retry_on_failure,
  pay_chooser_shows_four_loading_rows_then_only_held_tokens,
  pay_chooser_keeps_native_pax_and_offers_retry_when_unavailable,
  unknown_address_search_offers_the_supported_search_hint,
  receive_chart_draws_market_candles_and_supports_retry_and_ranges,
  slippage_validation_is_linked_to_its_field,
])
  test(scenario.name, scenario, 45_000);
