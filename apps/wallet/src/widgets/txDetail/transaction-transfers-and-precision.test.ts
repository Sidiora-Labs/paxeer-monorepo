// @vitest-environment jsdom
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { act, createElement, Fragment, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ethers } from 'ethers';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  onTestFinished,
  test,
  vi,
} from 'vitest';
import { initBlockscout } from '@/lib/data/client';
import { queryKeys } from '@/lib/queries/keys';
import { shortenAddress } from '@/lib/format';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { announceInjected, INJECTED_UUID, TestInjectedProvider } from '@/wallet/test/injected';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { TxDetailWidget } from './TxDetailWidget';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShellCore } from '@/widgets/shell/useShell';
import type { ShellCore } from '@/widgets/shell/context';
import { topRoute } from '@/widgets/shell/navigator';
import { getShellRoute } from '@/widgets/shell/registerShellRoute';
import type { Transaction } from '@/lib/data/types/transaction';
import './shell-route';
import { Dialog } from '@/components/ui/overlay';
import { useToast } from '@/components/ui';
import { pendingSendRepository, preferencesRepository } from '@/platform/storage/repositories';
import { virtualNetwork } from '@/lib/networks';
import { explorerUrl } from '@/lib/security/navigation';
import { formatRawTokenAmount } from '@/lib/locale/formatters';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import { txDetailWording } from './wording';
import { shortHash } from '@/widgets/swap/FactsGroup';
import { shortForm } from '@/components/ui/kit-styles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const injected = new TestInjectedProvider();
const owner = injected.wallet.address;
const router = '0x1111111111111111111111111111111111111111';
const pool = '0x2222222222222222222222222222222222222222';
const sender = '0x3333333333333333333333333333333333333333';
const hash = ethers.id('transaction detail fixture');
const codec = new ethers.Interface([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function decimals() view returns (uint8)',
  'function approve(address spender, uint256 amount)',
]);

// Explorer peer fixture: endpoint values come from the ERC-20 ABI codec.
// The production HTTP client, facade, query hook, wallet provider and widget run unchanged.
function transfer(from: string, to: string, value: bigint, symbol: string, decimals: unknown) {
  const event = codec.encodeEventLog(codec.getEvent('Transfer')!, [from, to, value]);
  const decoded = codec.parseLog(event)!;
  return {
    transaction_hash: hash,
    from: { hash: decoded.args[0] as string },
    to: { hash: decoded.args[1] as string },
    total: { value: decoded.args[2].toString() as string },
    token: { address_hash: pool, symbol, decimals, icon_url: '/wallet/default_icon.webp' },
  };
}

function transaction() {
  return {
    hash,
    from: { hash: owner },
    to: { hash: router },
    value: '0',
    fee: { value: ethers.parseEther('0.000021').toString() },
    status: 'ok' as string | null,
    raw_input: '0x',
    decoded_input: null as Transaction['decoded_input'],
    timestamp: '2026-01-01T00:00:00Z',
  };
}

let server: Server;
let expectedChain: number;
let dialogRoute: boolean;
let transactionStatus: number;
let transferResponseStatus: number;
let shell: ShellCore | null;
const realSetTimeout = globalThis.setTimeout;
let transfers: ReturnType<typeof transfer>[];
let tx: ReturnType<typeof transaction>;
let requests: string[];
let client: QueryClient;
let root: Root | null = null;
let container: HTMLDivElement;
let current: WalletContextValue | null = null;
let stopAnnouncement: (() => void) | undefined;

beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const read = parseWalletReadRequest(url);
    for (const [key, value] of Object.entries(walletReadResponseHeaders(read)))
      response.setHeader(key, value);
    expect(read.chainId).toBe(expectedChain);
    const path = url.pathname;
    requests.push(path);
    response.setHeader('Content-Type', 'application/json');
    if (path === `/api/v2/transactions/${hash}`) {
      response.statusCode = transactionStatus;
      response.end(JSON.stringify(transactionStatus === 200 ? tx : { message: 'Not found' }));
    } else if (path === `/api/v2/transactions/${hash}/token-transfers`) {
      response.statusCode = transferResponseStatus;
      response.end(JSON.stringify({ items: transfers, next_page_params: null }));
    } else if (path === `/api/v2/tokens/${router}`) {
      response.end(
        JSON.stringify({
          address_hash: router,
          name: 'Whole token',
          symbol: 'WHOLE',
          decimals: '0',
        })
      );
    } else {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: `Unexpected fixture request: ${path}` }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture did not bind a port');
  initBlockscout({ baseUrl: `http://127.0.0.1:${address.port}` });
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
});

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/');
  document.documentElement.setAttribute('data-interface', 'desktop');
  expectedChain = 125;
  dialogRoute = false;
  transactionStatus = 200;
  transferResponseStatus = 200;
  shell = null;
  localStorage.clear();
  sessionStorage.clear();
  injected.authorised = false;
  tx = transaction();
  transfers = [];
  requests = [];
  current = null;
  client = new QueryClient();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.useRealTimers();
  client.clear();
  stopAnnouncement?.();
  container.remove();
});

function Probe() {
  const wallet = useWallet();
  useLayoutEffect(() => {
    current = wallet;
  });
  return createElement(TxDetailWidget, {
    txHash: hash,
    header: (title) => createElement('h1', null, title),
    pinned: ({ network, hash }) =>
      createElement('output', { 'data-tx-explorer': true }, explorerUrl(`/tx/${hash}`, network)),
  });
}

async function until(check: () => boolean) {
  await expect
    .poll(async () => {
      await act(async () => {
        await new Promise((resolve) => realSetTimeout(resolve, 10));
        if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
      });
      return check();
    })
    .toBe(true);
}

function RouteProbe() {
  const core = useShellCore();
  const { toasts } = useToast();
  const wallet = useWallet();
  useLayoutEffect(() => {
    shell = core;
    current = wallet;
  });
  const route = topRoute(core.location);
  const Component = getShellRoute('tx-detail')!.component;
  const view = route.name === 'tx-detail' ? createElement(Component, { route }) : null;
  return createElement(
    Fragment,
    null,
    createElement('output', { 'data-toast-count': true }, String(toasts.length)),
    dialogRoute && view
      ? createElement(Dialog, {
          open: true,
          title: 'Transaction',
          onClose: () => core.closeSheet(),
          children: view,
        })
      : view
  );
}

async function mount(options: { settle?: boolean; route?: boolean } = {}) {
  const target = new EventTarget();
  stopAnnouncement = announceInjected(target, injected).stop;
  await act(async () => {
    root = createRoot(container);
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          LocaleProvider,
          null,
          createElement(WalletProvider, {
            config: null,
            identity: null,
            eventTarget: target,
            children: options.route
              ? createElement(ShellProvider, {
                  interface: 'desktop',
                  config: { hasRoute: () => true, hasPage: () => true },
                  children: createElement(RouteProbe),
                })
              : createElement(Probe),
          })
        )
      )
    );
  });
  await until(() => current?.status === 'signed-out' && current.injected.length === 1);
  await act(async () => {
    if (!current) throw new Error('Wallet did not mount');
    await current.connectInjected(INJECTED_UUID);
  });
  if (options.route) return;
  if (options.settle === false) {
    await until(() => current?.status === 'ready');
    return;
  }
  await until(
    () =>
      current?.status === 'ready' &&
      client.getQueryState(queryKeys.txDetail(hash))?.status === 'success' &&
      client.getQueryState(queryKeys.txTransfers(hash))?.status === 'success'
  );
  expect(requests).toEqual(
    expect.arrayContaining([
      `/api/v2/transactions/${hash}`,
      `/api/v2/transactions/${hash}/token-transfers`,
    ])
  );
  expect(current?.address).toBe(owner);
}

function headline() {
  const amount = container.querySelector('[data-ui="tx-amount"]');
  if (!amount) throw new Error('Transaction amount was not rendered');
  return amount.querySelector('[data-ui="fit-text"]')?.firstChild?.textContent;
}

function detail(label: string) {
  const element = Array.from(container.querySelectorAll('dt')).find(
    (term) => term.textContent === label
  );
  if (!element) throw new Error(`Detail was not rendered: ${label}`);
  return element.parentElement?.textContent;
}

async function tx_detail_first_transfer_selects_wallet_endpoints() {
  transfers = [
    transfer(router, pool, ethers.parseEther('900'), 'UNRELATED', 18),
    transfer(pool, owner.toLowerCase(), ethers.parseUnits('2.5', 6), 'OUTPUT', '6'),
  ];
  await mount();
  expect(headline()).toBe('+2.5 OUTPUT');
  expect(container.textContent).toContain('Received');
  expect(detail('From')).toBe(`From${shortenAddress(pool)}`);
  expect(container.textContent).not.toContain('UNRELATED');
  expect(detail('Status')).toBe('StatusConfirmed');
  expect(detail('Network fee')).toBe('Network fee0.000021 PAX');
}

async function tx_detail_multiple_wallet_transfers_keep_each_direction_and_counterparty() {
  tx.from = { hash: sender };
  transfers = [
    transfer(router, pool, 100n, 'UNRELATED', 0),
    transfer(owner.toLowerCase(), pool, 7n, 'WHOLE', 0),
    transfer(router, owner, ethers.parseUnits('1.25', 6), 'OUTPUT', 6),
  ];
  await mount();
  expect(headline()).toBe('−7 WHOLE → +1.25 OUTPUT');
  const rows = container.querySelector('[aria-label="Token transfers"]');
  expect(rows?.textContent).toContain(`Sent WHOLETo ${shortenAddress(pool)}−7 WHOLE`);
  expect(rows?.textContent).toContain(`Received OUTPUTFrom ${shortenAddress(router)}+1.25 OUTPUT`);
  expect(rows?.textContent).not.toContain('UNRELATED');
  expect(detail('Status')).toBe('StatusConfirmed');
  expect(detail('Network fee · Paid by sender')).toBe('Network fee · Paid by sender0.000021 PAX');
}

async function tx_detail_zero_decimals_preserves_numeric_and_string_zero() {
  const precision = Number(
    codec.decodeFunctionResult('decimals', codec.encodeFunctionResult('decimals', [0]))[0]
  );
  expect(precision).toBe(0);
  transfers = [transfer(sender, owner, 42n, 'WHOLE', precision)];
  await mount();
  expect(headline()).toBe('+42 WHOLE');
  expect(detail('From')).toBe(`From${shortenAddress(sender)}`);
  await act(async () => {
    transfers = [transfer(owner, sender, 17n, 'WHOLE', '0')];
    await client.refetchQueries({ queryKey: queryKeys.txTransfers(hash) });
  });
  await until(() => headline() === '−17 WHOLE');
  expect(detail('To')).toBe(`To${shortenAddress(sender)}`);
}

async function tx_detail_native_transfer_retains_native_scale() {
  tx.value = ethers.parseEther('2').toString();
  await mount();
  expect(headline()).toBe('−2 PAX');
  expect(detail('To')).toBe(`To${shortenAddress(router)}`);
}

async function tx_detail_unrelated_logs_are_not_wallet_movements() {
  tx.from = { hash: sender };
  transfers = [transfer(router, pool, 42n, 'OTHER', 0)];
  await mount();
  expect(headline()).toBe('No wallet transfer');
  expect(container.textContent).not.toContain('OTHER');
  expect(container.textContent).not.toContain('Received');
}

test(
  tx_detail_first_transfer_selects_wallet_endpoints.name,
  tx_detail_first_transfer_selects_wallet_endpoints
);
test(
  tx_detail_multiple_wallet_transfers_keep_each_direction_and_counterparty.name,
  tx_detail_multiple_wallet_transfers_keep_each_direction_and_counterparty
);
test(
  tx_detail_zero_decimals_preserves_numeric_and_string_zero.name,
  tx_detail_zero_decimals_preserves_numeric_and_string_zero
);
test(
  tx_detail_native_transfer_retains_native_scale.name,
  tx_detail_native_transfer_retains_native_scale
);
test(
  tx_detail_unrelated_logs_are_not_wallet_movements.name,
  tx_detail_unrelated_logs_are_not_wallet_movements
);

test.each([null, undefined, '', ' ', false, -1, 1.5, '1.5', '1e2', 81, '81', 255, NaN, Infinity])(
  'tx_detail_unknown_precision_stays_explicit_in_headline_and_rows: %s',
  async function tx_detail_unknown_precision_stays_explicit_in_headline_and_rows(precision) {
    transfers = [transfer(sender, owner, 42n, 'UNKNOWN', precision)];
    await mount();
    expect(headline()).toBe('— UNKNOWN');
    await act(async () => {
      transfers.push(transfer(owner, router, 7n, 'WHOLE', 0));
      await client.refetchQueries({ queryKey: queryKeys.txTransfers(hash) });
    });
    await until(() => headline() === '−7 WHOLE → — UNKNOWN');
    const rows = container.querySelector('[aria-label="Token transfers"]');
    expect(rows?.textContent).toContain('— UNKNOWN');
    expect(rows?.textContent).toContain('−7 WHOLE');
  }
);

async function tx_detail_native_swap_includes_paid_and_received_assets() {
  tx.value = ethers.parseEther('1.500000000000000001').toString();
  transfers = [transfer(router, owner, 7n, 'WHOLE', 0)];
  await mount();
  expect(container.querySelector('h1')?.textContent).toBe('Swap');
  expect(headline()).toBe('−1.500000000000000001 PAX → +7 WHOLE');
}

async function tx_detail_token_swap_includes_both_legs() {
  transfers = [
    transfer(owner, router, 42n, 'WHOLE', 0),
    transfer(router, owner, 1250000n, 'OUTPUT', 6),
  ];
  await mount();
  expect(container.querySelector('h1')?.textContent).toBe('Swap');
  expect(headline()).toBe('−42 WHOLE → +1.25 OUTPUT');
}

async function tx_detail_approval_shows_spender_and_exact_or_unlimited_amount() {
  tx.raw_input = codec.encodeFunctionData('approve', [pool, 42n]);
  await mount();
  await until(() => container.querySelector('h1')?.textContent === 'Approve WHOLE');
  expect(detail('Spender')).toBe(`Spender${shortenAddress(ethers.getAddress(pool))}`);
  expect(detail('Approval amount')).toBe('Approval amount42');
  expect(container.querySelector('[data-ui="tx-amount"]')).toBeNull();
  await act(async () => {
    tx.raw_input = codec.encodeFunctionData('approve', [pool, ethers.MaxUint256]);
    await client.refetchQueries({ queryKey: queryKeys.txDetail(hash) });
  });
  await until(() => detail('Approval amount') === 'Approval amountUnlimited');
}

async function tx_detail_contract_call_shows_method_without_zero_amount() {
  const call = new ethers.Interface(['function settle(uint256 epoch)']);
  tx.raw_input = call.encodeFunctionData('settle', [7n]);
  tx.decoded_input = {
    method_id: tx.raw_input.slice(0, 10),
    method_call: 'settle(uint256 epoch)',
    parameters: [{ name: 'epoch', type: 'uint256', value: '7' }],
  };
  await mount();
  expect(container.querySelector('h1')?.textContent).toBe('Contract call');
  expect(detail('Method')).toBe('Methodsettle(uint256 epoch)');
  expect(container.querySelector('[data-ui="tx-amount"]')).toBeNull();
}

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await new Promise((resolve) => realSetTimeout(resolve, 50));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

function rememberPendingSend() {
  pendingSendRepository.write({
    symbol: 'PAX',
    amount: '2',
    decimals: 18,
    recipient: router,
    txHash: hash,
    timestamp: Date.now(),
  });
}

async function tx_detail_not_found_polls_as_pending_then_displays_indexed_record() {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  transactionStatus = 404;
  rememberPendingSend();
  await mount({ settle: false });
  await until(() => container.textContent?.includes('Pending') === true);
  expect(container.textContent).not.toContain('Couldn’t load');
  transactionStatus = 200;
  tx.value = ethers.parseEther('2').toString();
  const reads = requests.length;
  await tick(4000);
  expect(requests.slice(reads)).toEqual(
    expect.arrayContaining([
      `/api/v2/transactions/${hash}`,
      `/api/v2/transactions/${hash}/token-transfers`,
    ])
  );
  expect(headline()).toBe('−2 PAX');
  expect(detail('Status')).toBe('StatusConfirmed');
}

async function tx_detail_pending_poll_refreshes_transfers_at_confirmation() {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  tx.status = null;
  tx.raw_input = '0x12345678';
  await mount();
  expect(detail('Status')).toBe('StatusPending');
  tx.status = 'ok';
  transfers = [transfer(router, owner, 42n, 'WHOLE', 0)];
  await tick(4000);
  expect(headline()).toBe('+42 WHOLE');
  expect(detail('Status')).toBe('StatusConfirmed');
  expect(container.textContent).toContain('Received WHOLE');
}

async function tx_detail_transfer_failure_has_retry_and_retains_transaction() {
  transferResponseStatus = 503;
  tx.value = ethers.parseEther('2').toString();
  await mount({ settle: false });
  await until(() => container.textContent?.includes('Token transfers unavailable') === true);
  expect(detail('Status')).toBe('StatusConfirmed');
  expect(headline()).toBe('−2 PAX');
  transferResponseStatus = 200;
  transfers = [transfer(owner, router, 42n, 'WHOLE', 0)];
  const retry = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'Retry'
  );
  expect(retry).toBeDefined();
  await act(async () => retry!.click());
  await until(() => headline() === '−42 WHOLE');
  expect(container.textContent).not.toContain('Token transfers unavailable');
}

async function tx_detail_long_pending_slows_polling_and_explains_status() {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  tx.status = null;
  tx.value = ethers.parseEther('2').toString();
  await mount();
  vi.setSystemTime(Date.now() + 10 * 60_000);
  await tick(4000);
  expect(container.textContent).toContain('Still pending. Check it in the explorer.');
  const reads = requests.length;
  await tick(29_000);
  expect(requests).toHaveLength(reads);
  await tick(1000);
  expect(requests.slice(reads)).toEqual(
    expect.arrayContaining([
      `/api/v2/transactions/${hash}`,
      `/api/v2/transactions/${hash}/token-transfers`,
    ])
  );
}

async function tx_detail_not_found_grace_expires_after_five_minutes() {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  transactionStatus = 404;
  rememberPendingSend();
  await mount({ settle: false });
  await until(() => container.textContent?.includes('Pending') === true);
  vi.setSystemTime(Date.now() + 5 * 60_000);
  await tick(4000);
  expect(container.textContent).not.toContain('Pending');
  expect(container.querySelector('h2')?.textContent).toBe("Couldn't load this transaction.");
  const reads = requests.length;
  await tick(30_000);
  expect(requests).toHaveLength(reads);
}

async function tx_detail_token_navigation_replaces_sheet_and_back_returns_to_portfolio() {
  transfers = [transfer(router, owner, 42n, 'WHOLE', 0), transfer(router, owner, 7n, 'OUTPUT', 0)];
  await mount({ route: true });
  expect(shell).not.toBeNull();
  await act(async () => shell!.openSheet({ name: 'tx-detail', hash }));
  await until(() => container.querySelector('[aria-label="Token transfers"] button') !== null);
  const depth = shell!.depth;
  const rows = container.querySelector('[aria-label="Token transfers"]')!;
  await act(async () => rows.querySelector<HTMLButtonElement>('button')!.click());
  await new Promise((resolve) => realSetTimeout(resolve, 30));
  expect(topRoute(shell!.location)).toEqual({ name: 'token-detail', token: pool, symbol: 'WHOLE' });
  expect(shell!.location.sheets).toHaveLength(0);
  expect(shell!.depth).toBe(depth);
  await act(async () => {
    const popped = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true })
    );
    shell!.pop();
    await popped;
  });
  expect(topRoute(shell!.location)).toEqual({ name: 'portfolio' });
  expect(shell!.location.sheets).toHaveLength(0);
}

async function tx_detail_fact_values_contain_copy_live_regions() {
  tx.value = ethers.parseEther('2').toString();
  await mount();
  const regions = container.querySelectorAll('dd [aria-live="polite"]');
  expect(regions.length).toBeGreaterThan(0);
  for (const region of regions)
    expect(region.closest('.relative')?.closest('dd')).toBe(region.closest('dd'));
}

for (const scenario of [
  tx_detail_native_swap_includes_paid_and_received_assets,
  tx_detail_token_swap_includes_both_legs,
  tx_detail_approval_shows_spender_and_exact_or_unlimited_amount,
  tx_detail_contract_call_shows_method_without_zero_amount,
  tx_detail_not_found_polls_as_pending_then_displays_indexed_record,
  tx_detail_pending_poll_refreshes_transfers_at_confirmation,
  tx_detail_transfer_failure_has_retry_and_retains_transaction,
  tx_detail_long_pending_slows_polling_and_explains_status,
  tx_detail_not_found_grace_expires_after_five_minutes,
  tx_detail_token_navigation_replaces_sheet_and_back_returns_to_portfolio,
  tx_detail_fact_values_contain_copy_live_regions,
])
  test(scenario.name, scenario);

async function tx_detail_received_fee_is_unsigned_and_paid_by_sender() {
  tx.from = { hash: sender };
  tx.to = { hash: owner };
  tx.value = ethers.parseEther('2').toString();
  await mount();
  expect(detail('Network fee · Paid by sender')).toBe('Network fee · Paid by sender0.000021 PAX');
  expect(headline()).toBe('+2 PAX');
}

async function tx_detail_self_transfer_has_no_sign_and_its_own_title() {
  tx.to = { hash: owner };
  tx.value = ethers.parseEther('2').toString();
  await mount();
  expect(container.querySelector('h1')?.textContent).toBe('Sent to self');
  expect(headline()).toBe('2 PAX');
  expect(detail('Network fee')).toBe('Network fee0.000021 PAX');
}

async function tx_detail_transfer_rows_use_the_same_logo_as_the_hero() {
  transfers = [transfer(sender, owner, 42n, 'WHOLE', 0)];
  await mount();
  const heroLogo = container.querySelector('[data-ui="token-logo"] img');
  const rowLogo = container.querySelector(
    '[aria-label="Token transfers"] [data-ui="token-logo"] img'
  );
  expect(heroLogo?.getAttribute('src')).toBe('/wallet/default_icon.webp');
  expect(rowLogo?.getAttribute('src')).toBe(heroLogo?.getAttribute('src'));
}

async function tx_detail_shared_amounts_preserve_large_integer_digits() {
  const raw = '123456789012345678901234567890';
  transfers = [transfer(owner, sender, BigInt(raw), 'WHOLE', 0)];
  await mount();
  expect(headline()).toBe(`−${formatRawTokenAmount(raw, 0, 'en')} WHOLE`);
  expect(container.querySelector('[aria-label="Token transfers"]')?.textContent).toContain(
    '−123,456,789,012,345,678,901,234,567,890 WHOLE'
  );
  expect(shortHash(hash)).toBe(shortForm(hash));
  expect(detail('Hash')).toBe(`Hash${shortForm(hash)}`);
  expect(container.querySelector('dd .font-mono')).not.toBeNull();
  expect(container.querySelector('[data-ui="facts"]')?.classList.contains('rounded-card')).toBe(
    true
  );
}

async function tx_detail_virtual_chain_uses_the_queried_network_explorer() {
  const network = {
    ...virtualNetwork(125000007, 'Seven'),
    rpcUrl: 'https://api7.mainnet-beta.paxeer.network/chain/7',
    explorerUrl: 'https://paxscan.io/chains/7',
  };
  expectedChain = network.chainId;
  const preferences = preferencesRepository.read();
  preferencesRepository.write({
    ...preferences,
    activeChainId: network.chainId,
    networks: [network],
  });
  tx.value = ethers.parseEther('2').toString();
  await mount();
  expect(detail('Network')).toBe('NetworkSeven');
  expect(container.querySelector('[data-tx-explorer]')?.textContent).toBe(
    `${network.explorerUrl}/tx/${hash}`
  );
  expect(container.querySelector('[data-tx-explorer]')?.textContent).toContain(
    `/chains/7/tx/${hash}`
  );
}

async function tx_detail_desktop_actions_stay_outside_the_scrolling_body() {
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  onTestFinished(() => {
    if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
    else Reflect.deleteProperty(navigator, 'clipboard');
  });
  dialogRoute = true;
  tx.value = ethers.parseEther('2').toString();
  await mount({ route: true });
  await act(async () => shell!.openSheet({ name: 'tx-detail', hash }));
  await until(() => document.querySelector('[data-overlay-footer] button') !== null);
  const panel = document.querySelector('[data-overlay-panel]')!;
  const footer = panel.querySelector('[data-overlay-footer]')!;
  expect(footer.parentElement).toBe(panel);
  expect(footer.classList.contains('shrink-0')).toBe(true);
  expect(footer.textContent).toBe('View in explorer');
  expect(panel.querySelector('[data-overlay-body] [data-overlay-footer]')).toBeNull();
  expect(panel.querySelector('[data-overlay-body]')?.classList.contains('overflow-y-auto')).toBe(
    true
  );
  const copy = panel.querySelector<HTMLButtonElement>(
    'button[aria-label="Copy transaction hash"]'
  )!;
  const toastCount = container.querySelector('[data-toast-count]')!.textContent;
  await act(async () => copy.click());
  expect(writeText).toHaveBeenCalledExactlyOnceWith(hash);
  expect(copy.getAttribute('aria-label')).toBe('Copied');
  expect(panel.querySelector('dd [aria-live="polite"]')?.closest('dd')).not.toBeNull();
  expect(
    Array.from(panel.querySelectorAll('[aria-live="polite"]')).some(
      (status) => status.textContent === 'Copied'
    )
  ).toBe(true);
  expect(container.querySelector('[data-toast-count]')!.textContent).toBe(toastCount);
  await act(async () => shell!.closeSheet());
  await until(() => document.querySelector('[data-overlay-footer]') === null);
}

async function tx_detail_unavailable_explorer_does_not_offer_an_action() {
  dialogRoute = true;
  const network = {
    ...virtualNetwork(125000007, 'Seven'),
    rpcUrl: 'https://api7.mainnet-beta.paxeer.network/chain/7',
    explorerUrl: 'https://paxscan.io/?network=7',
  };
  expectedChain = network.chainId;
  const preferences = preferencesRepository.read();
  preferencesRepository.write({
    ...preferences,
    activeChainId: network.chainId,
    networks: [network],
  });
  tx.value = ethers.parseEther('2').toString();
  await mount({ route: true });
  await act(async () => shell!.openSheet({ name: 'tx-detail', hash }));
  await until(() => document.querySelector('[data-ui="tx-amount"]') !== null);
  expect(document.querySelector('[data-overlay-footer]')).toBeNull();
  expect(document.querySelector('[data-overlay-body]')?.textContent).not.toContain(
    'View in explorer'
  );
}

for (const scenario of [
  tx_detail_received_fee_is_unsigned_and_paid_by_sender,
  tx_detail_self_transfer_has_no_sign_and_its_own_title,
  tx_detail_transfer_rows_use_the_same_logo_as_the_hero,
  tx_detail_shared_amounts_preserve_large_integer_digits,
  tx_detail_virtual_chain_uses_the_queried_network_explorer,
  tx_detail_desktop_actions_stay_outside_the_scrolling_body,
  tx_detail_unavailable_explorer_does_not_offer_an_action,
])
  test(scenario.name, scenario);

test.each(SUPPORTED_LOCALES)(
  'tx_detail_localizes_dates_amounts_and_view_wording: %s',
  async function tx_detail_localizes_dates_amounts_and_view_wording(locale) {
    const preferences = preferencesRepository.read();
    preferencesRepository.write({ ...preferences, language: locale });
    transfers = [transfer(sender, owner, 1234567n, 'OUTPUT', 6)];
    await mount();
    expect(headline()).toBe(`+${formatRawTokenAmount('1234567', 6, locale)} OUTPUT`);
    const values = Array.from(container.querySelectorAll('dd')).map((value) => value.textContent);
    expect(values).toContain(
      new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(tx.timestamp)
      )
    );
    await act(async () => {
      transfers = [transfer(sender, owner, 42n, 'UNKNOWN', null)];
      await client.refetchQueries({ queryKey: queryKeys.txTransfers(hash) });
    });
    await until(() => headline() === '— UNKNOWN');
    expect(container.textContent).not.toContain('raw:');
    expect(Object.keys(txDetailWording[locale])).toEqual(Object.keys(txDetailWording.en));
  }
);

async function tx_detail_load_failure_uses_safe_local_wording() {
  const preferences = preferencesRepository.read();
  preferencesRepository.write({ ...preferences, language: 'de' });
  transactionStatus = 500;
  await mount({ settle: false });
  await until(() => container.querySelector('h2') !== null);
  expect(container.querySelector('h2')?.textContent).toBe(
    'Diese Transaktion konnte nicht geladen werden.'
  );
  expect(container.querySelector('h2')?.className).toContain('text-title');
  expect(container.textContent).not.toMatch(/500|Not found|Error/);
}

test(
  tx_detail_load_failure_uses_safe_local_wording.name,
  tx_detail_load_failure_uses_safe_local_wording
);
