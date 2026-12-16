import { createRequire } from 'node:module';
import { resolve } from 'node:path';

interface TestDocument {
  window: Window & typeof globalThis;
}
const {
  JSDOM,
}: {
  JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => TestDocument;
} = createRequire(resolve(__dirname, '../../package.json'))('jsdom');
import { act, createElement, useLayoutEffect, type ReactElement } from 'react';
import type { Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { ethers } from 'ethers';
import { createSwapEvm } from '@/lib/swap/evm-22-33-121.fixture';
import { setSwapNetwork } from '@/lib/swap/network';
import { CONTRACTS } from '@/lib/swap/sdk';
import { topRoute } from '@/widgets/shell/navigator';
import type { UseSwapQuotesOptions } from '@/widgets/swap/useSwapQuotes';

let dom: TestDocument;
let root: Root | null = null;
let host: HTMLDivElement;
let createRoot: typeof import('react-dom/client').createRoot;
let shellModule: typeof import('@/widgets/shell/ShellProvider');
let shellHooks: typeof import('@/widgets/shell/useShell');
let localeModule: typeof import('@/providers/LocaleProvider');
let reviewModule: typeof import('@/widgets/swap/SwapReviewSheet');
let resultModule: typeof import('@/widgets/swap/SwapResult');
let selectionModule: typeof import('@/widgets/swap/useSwapQuoteSelection');
let sessionModule: typeof import('@/widgets/swap/swapSession');
let evm: Awaited<ReturnType<typeof createSwapEvm>>;
let stack: Awaited<ReturnType<typeof evm.markets>>;
let options: UseSwapQuotesOptions;
const globals = new Map<string, PropertyDescriptor | undefined>();

beforeAll(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://wallet.local/wallet/',
    pretendToBeVisual: true,
  });
  for (const key of [
    'window',
    'document',
    'navigator',
    'HTMLElement',
    'Element',
    'Node',
    'Event',
    'CustomEvent',
    'KeyboardEvent',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'HTMLDialogElement',
    'localStorage',
    'sessionStorage',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ]) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const value: unknown = Reflect.get(dom.window, key);
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value:
        typeof value === 'function' &&
        ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(key)
          ? value.bind(dom.window)
          : value,
    });
  }
  globals.set(
    'IS_REACT_ACT_ENVIRONMENT',
    Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  );
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    value: true,
    writable: true,
    configurable: true,
  });
  ({ createRoot } = await import('react-dom/client'));
  shellModule = await import('@/widgets/shell/ShellProvider');
  shellHooks = await import('@/widgets/shell/useShell');
  localeModule = await import('@/providers/LocaleProvider');
  reviewModule = await import('@/widgets/swap/SwapReviewSheet');
  resultModule = await import('@/widgets/swap/SwapResult');
  selectionModule = await import('@/widgets/swap/useSwapQuoteSelection');
  sessionModule = await import('@/widgets/swap/swapSession');
  await import('@/widgets/swap/shell-route');
  await import('@/widgets/receive/shell-route');
  evm = await createSwapEvm();
  stack = await evm.markets();
}, 180_000);

beforeEach(async () => {
  document.documentElement.setAttribute('data-interface', 'desktop');
  window.history.replaceState(null, '', '/wallet/');
  sessionModule.publishSwapSession(null);
  setSwapNetwork({
    chainId: 125,
    endpoint: 'memory://swap-review',
    provider: evm.provider,
    indexerUrl: '/wallet/api/wallet',
    metadataUrl: '/wallet/api/sidiora/metadata',
  });
  options = {
    fromToken: stack.markets[0].token,
    toToken: stack.markets[1].token,
    fromAmount: '1.000001',
    slippageBps: 50,
    recipient: evm.owner,
    debounceMs: 0,
  };
  await stack.send(stack.markets[0].contract, 'approve', CONTRACTS.Router, 0);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
  sessionModule.publishSwapSession(null);
});

afterAll(() => {
  evm?.provider.destroy();
  dom?.window.close();
  for (const [key, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

async function render(element: ReactElement, iface: 'phone' | 'desktop' = 'desktop') {
  document.documentElement.setAttribute('data-interface', iface);
  await act(async () =>
    root!.render(
      createElement(localeModule.LocaleProvider, {
        children: createElement(shellModule.ShellProvider, { interface: iface, children: element }),
      })
    )
  );
}

async function until(assertion: () => void) {
  await expect
    .poll(
      async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
        assertion();
        return true;
      },
      { timeout: 10_000, interval: 20 }
    )
    .toBe(true);
}

function RouteView({ onReady }: { onReady?: (historyLength: number) => void }) {
  const shell = shellHooks.useShell();
  useLayoutEffect(() => onReady?.(window.history.length), [onReady]);
  const route = topRoute(shell.location);
  const page =
    route.name === 'swap-review'
      ? 'page' in route && route.page === 'result'
        ? createElement(resultModule.SwapResult)
        : createElement(reviewModule.SwapReviewSheet)
      : null;
  return createElement(
    'main',
    null,
    createElement('output', { 'data-route': true }, route.name),
    page
  );
}

async function cold_swap_review_returns_to_the_form_on_both_interfaces() {
  for (const iface of ['phone', 'desktop'] as const) {
    window.history.replaceState(null, '', '/wallet/?screen=swap-review');
    let length = window.history.length;
    await render(
      createElement(RouteView, {
        onReady: (historyLength) => {
          length = historyLength;
        },
      }),
      iface
    );
    await until(() => expect(host.querySelector('[data-route]')?.textContent).toBe('swap'));
    expect(window.location.search).toBe('?screen=swap');
    expect(window.history.length).toBe(length);
    expect(host.querySelector('[aria-label="Loading quote"]')).toBeNull();
    await act(async () => root!.unmount());
    root = createRoot(host);
  }
}

async function cold_swap_result_returns_to_the_form() {
  window.history.replaceState(null, '', '/wallet/?screen=swap-review&page=result');
  await render(createElement(RouteView));
  await until(() => expect(host.querySelector('[data-route]')?.textContent).toBe('swap'));
  expect(window.location.search).toBe('?screen=swap');
}

function FundingView() {
  const shell = shellHooks.useShell();
  return createElement(
    'main',
    null,
    createElement('output', { 'data-route': true }, topRoute(shell.location).name),
    createElement(resultModule.SwapFundingButton)
  );
}

async function get_pax_opens_receive_inside_the_wallet() {
  for (const iface of ['phone', 'desktop'] as const) {
    window.history.replaceState(null, '', '/wallet/?screen=swap-review&page=result');
    await render(createElement(FundingView), iface);
    const button = Array.from(host.querySelectorAll('button')).find(
      (item) => item.textContent === 'Get PAX'
    );
    expect(button).toBeDefined();
    await act(async () => button!.click());
    expect(host.querySelector('[data-route]')?.textContent).toBe('receive');
    expect(window.location.pathname).toBe('/wallet/');
    expect(window.location.search).toBe('?screen=receive');
    await act(async () => root!.unmount());
    root = createRoot(host);
  }
}

function AllowanceView() {
  const selection = selectionModule.useSwapQuoteSelection(options);
  const { requirement, retry, build } = selectionModule.useSwapApprovalRequirement(
    selection.approval
  );
  return createElement(
    'main',
    null,
    createElement(
      'button',
      { onClick: selection.openApproval, disabled: !selection.quotes.bestQuote },
      'Review'
    ),
    createElement('button', { onClick: retry }, 'Check allowance'),
    createElement('output', { 'data-quote': true }, selection.quotes.bestQuote?.amountIn ?? ''),
    createElement('output', { 'data-requirement': true }, requirement.status),
    createElement('output', { 'data-build': true }, build?.transactions.length ?? ''),
    createElement(reviewModule.SwapApprovalDetails, { requirement, onRetry: retry }),
    createElement(
      'button',
      { disabled: !build || !selectionModule.canConfirmSwapApproval(requirement) },
      reviewModule.swapConfirmLabel(requirement, 'Confirm Swap')
    )
  );
}

async function openReview() {
  await render(createElement(AllowanceView));
  await until(() => expect(host.querySelector('[data-quote]')?.textContent).toBe('1000001'));
  await act(async () => host.querySelector('button')!.click());
  expect(Array.from(host.querySelectorAll('button')).at(-1)!.disabled).toBe(true);
  expect(host.querySelector('[data-build]')?.textContent).toBe('');
  await until(() =>
    expect(host.querySelector('[data-requirement]')?.textContent).not.toBe('checking')
  );
}

async function swap_review_shows_the_exact_approval_amount_from_the_quote() {
  await openReview();
  expect(host.querySelector('[data-requirement]')?.textContent).toBe('required');
  expect(host.textContent).toContain('Approval');
  expect(host.textContent).toContain(CONTRACTS.Router);
  expect(host.querySelector('[data-build]')?.textContent).toBe('2');
  expect(host.textContent).toContain('Allow 1.000001 FIRST for this swap');
  const confirm = Array.from(host.querySelectorAll('button')).find(
    (item) => item.textContent === 'Approve and swap'
  );
  expect(confirm).toBeDefined();
  expect(await stack.markets[0].contract.allowance(evm.owner, CONTRACTS.Router)).toBe(0n);
  // The review enables "Approve and swap" because the execution path approves exactly the quoted amount.
  expect(confirm!.disabled).toBe(false);
  await stack.send(stack.markets[0].contract, 'approve', CONTRACTS.Router, ethers.MaxUint256);
  await act(async () =>
    Array.from(host.querySelectorAll('button'))
      .find((item) => item.textContent === 'Check allowance')!
      .click()
  );
  await until(() =>
    expect(host.querySelector('[data-requirement]')?.textContent).toBe('not-required')
  );
  expect(host.querySelector('dt')).toBeNull();
  expect(host.querySelector('[data-build]')?.textContent).toBe('1');
  expect(
    Array.from(host.querySelectorAll('button')).find((item) => item.textContent === 'Confirm Swap')!
      .disabled
  ).toBe(false);
}

async function swap_review_allows_retry_after_an_allowance_read_is_unavailable() {
  await openReview();
  setSwapNetwork({
    chainId: 126,
    endpoint: 'memory://other-network',
    provider: evm.provider,
    indexerUrl: '/wallet/api/wallet',
    metadataUrl: '/wallet/api/sidiora/metadata',
  });
  await act(async () =>
    Array.from(host.querySelectorAll('button'))
      .find((item) => item.textContent === 'Check allowance')!
      .click()
  );
  await until(() =>
    expect(host.querySelector('[data-requirement]')?.textContent).toBe('unavailable')
  );
  expect(host.textContent).toContain('Your token allowance could not be checked. Try again.');
  const retry = Array.from(host.querySelectorAll('button')).find(
    (item) => item.textContent === 'Retry'
  );
  expect(retry).toBeDefined();
  await act(async () => retry!.click());
  await until(() =>
    expect(host.querySelector('[data-requirement]')?.textContent).toBe('unavailable')
  );
  expect(
    Array.from(host.querySelectorAll('button')).find(
      (item) => item.textContent === 'Token approval is not available'
    )!.disabled
  ).toBe(true);
}

test(
  'cold_swap_review_returns_to_the_form_on_both_interfaces',
  cold_swap_review_returns_to_the_form_on_both_interfaces
);
test('cold_swap_result_returns_to_the_form', cold_swap_result_returns_to_the_form);
test('get_pax_opens_receive_inside_the_wallet', get_pax_opens_receive_inside_the_wallet);
test(
  'swap_review_shows_the_exact_approval_amount_from_the_quote',
  { timeout: 20_000 },
  swap_review_shows_the_exact_approval_amount_from_the_quote
);
test(
  'swap_review_allows_retry_after_an_allowance_read_is_unavailable',
  { timeout: 20_000 },
  swap_review_allows_retry_after_an_allowance_read_is_unavailable
);
