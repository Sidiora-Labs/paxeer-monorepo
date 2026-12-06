// @vitest-environment jsdom
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ethers } from 'ethers';
import { MotionConfig } from 'framer-motion';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { getSlippageMessages, SLIPPAGE_MESSAGES } from '@/lib/locale/slippage-messages';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { OPEN_CONFIG } from '@/widgets/shell/navigator';
import { NATIVE_PAX } from '@/lib/swap/constants';
import { TOKENS } from '@/lib/swap/sdk';
import { quoteNetwork, setSwapNetwork } from '@/lib/swap/network';
import type { SwapBuild } from '@/lib/swap/build';
import { SwapSlippageSheet } from './SwapSlippageSheet';
import { SwapReviewSheet } from './SwapReviewSheet';
import { publishSwapSession, type SwapSession } from './swapSession';
import { useJournaledSwapExecution } from './useSwapExecution';
import type { SwapApproval } from './useSwapQuoteSelection';
import { fill } from './wording';

let root: Root;
let container: HTMLDivElement;
let provider: ReviewProvider;

class ReviewProvider extends ethers.AbstractProvider {
  override async getNetwork() {
    return ethers.Network.from(125);
  }
  override async getTransactionCount() {
    return 0;
  }
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.dataset.interface = 'phone';
  window.history.replaceState(null, '', '/wallet/?screen=swap-review');
  provider = new ReviewProvider();
  setSwapNetwork({
    chainId: 125,
    endpoint: 'memory://slippage-review',
    provider,
    indexerUrl: '/indexer',
    metadataUrl: '/metadata',
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  publishSwapSession(null);
  container.remove();
  provider.destroy();
});

function Language({ locale, children }: { locale: Locale; children: ReactNode }) {
  const { setLocale } = useLocale();
  useLayoutEffect(() => setLocale(locale), [locale, setLocale]);
  return children;
}

async function render(children: ReactNode, locale: Locale = 'en') {
  await act(async () => {
    root.render(
      <LocaleProvider>
        <Language locale={locale}>
          <MotionConfig isStatic>{children}</MotionConfig>
        </Language>
      </LocaleProvider>
    );
  });
}

async function input(text: string) {
  const field = document.querySelector<HTMLInputElement>('#pax-swap-slippage-custom')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return field;
}

function confirmButton() {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'Confirm'
  )!;
}

async function sheet(locale: Locale = 'en') {
  const onConfirm = vi.fn<(bps: number) => void>();
  const onClose = vi.fn<() => void>();
  await render(
    <SwapSlippageSheet open slippageBps={150} onConfirm={onConfirm} onClose={onClose} />,
    locale
  );
  return { onConfirm, onClose };
}

it.each([
  ['10', 1000, '10.00'],
  ['49.99', 4999, '49.99'],
] as const)('confirms %s percent with a red warning and exact basis points', async (text, bps, percent) => {
  const { onConfirm, onClose } = await sheet();
  const field = await input(text);
  const notice = document.querySelector('[role="alert"][data-tone="error"]');
  expect(notice?.textContent).toBe(
    `High slippage (${percent}%) may result in unfavorable swap rates or front-running.`
  );
  expect(field.hasAttribute('aria-invalid')).toBe(false);
  expect(confirmButton().disabled).toBe(false);
  await act(async () => confirmButton().click());
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith(bps);
  expect(onClose).toHaveBeenCalledOnce();
});

it('refuses 50 percent with the range linked to the field', async () => {
  const { onConfirm, onClose } = await sheet();
  const field = await input('50');
  expect(field.getAttribute('aria-invalid')).toBe('true');
  const error = document.getElementById(field.getAttribute('aria-describedby')!);
  expect(error?.getAttribute('role')).toBe('alert');
  expect(error?.textContent).toBe('Enter 0.01% to 49.99%');
  expect(confirmButton().disabled).toBe(true);
  await act(async () => confirmButton().click());
  expect(onConfirm).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it('shows only the amber hint at 5 percent', async () => {
  await sheet();
  await input('5');
  expect(document.querySelector('[data-tone="warning"]')?.textContent).toBe(
    'High tolerance: you may get a worse price.'
  );
  expect(document.querySelector('[data-tone="error"]')).toBeNull();
  expect(confirmButton().disabled).toBe(false);
});

it.each(SUPPORTED_LOCALES)('provides and renders both slippage messages in %s', async (locale) => {
  expect(Object.keys(SLIPPAGE_MESSAGES).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  const words = getSlippageMessages(locale);
  expect(words.veryHigh).toContain('{percent}');
  expect(words.range).toContain('0.01%');
  expect(words.range).toContain('49.99%');
  if (locale !== 'en') {
    expect(words.veryHigh).not.toBe(SLIPPAGE_MESSAGES.en.veryHigh);
    expect(words.range).not.toBe(SLIPPAGE_MESSAGES.en.range);
  }
  await sheet(locale);
  await input('10');
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    fill(words.veryHigh, { percent: '10.00' })
  );
  await input('50');
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(words.range);
});

const reviewContext = {
  account: null,
  chainId: 125,
  getSigner: async () => {
    throw new Error('Review does not sign');
  },
  isCurrent: () => true,
};

function Review({
  approval,
  confirm,
}: {
  approval: SwapApproval;
  confirm: (build: SwapBuild) => Promise<void>;
}) {
  const execution = useJournaledSwapExecution(reviewContext);
  const session: SwapSession = {
    approval,
    frozen: approval,
    execution,
    signing: false,
    refreezing: false,
    sessionSwap: false,
    leaving: false,
    online: true,
    rateInverted: false,
    paxPrice: 1,
    paxBalanceRaw: 10n ** 18n,
    payToken: approval.quote.tokenIn,
    quotes: {
      quotes: [approval.quote],
      bestQuote: approval.quote,
      quoting: false,
      quoteError: '',
      quoteExpiresAt: approval.expiresAt,
      quoteSecondsLeft: 30,
      refresh() {},
      clear() {},
      status: 'ready',
    },
    actions: {
      confirm,
      cancel() {},
      finish() {},
      retry() {},
      refreshQuote() {},
      openInfo() {},
      toggleRate() {},
      markLeaving() {},
    },
  };
  useLayoutEffect(() => publishSwapSession(session));
  return <SwapReviewSheet />;
}

it.each([1000, 150])('reviews the frozen %s bps with the correct warning and value colour', async (bps) => {
  document.documentElement.dataset.interface = 'desktop';
  const network = quoteNetwork();
  const approval: SwapApproval = {
    identity: String(bps),
    slippageBps: bps,
    recipient: '0x0000000000000000000000000000000000000125',
    fromAmount: '0.001',
    expiresAt: network.expiresAt,
    quote: {
      protocol: 'pecor',
      protocolLabel: 'PECOR',
      tokenIn: NATIVE_PAX,
      tokenOut: TOKENS.WETH,
      amountIn: '1000',
      amountOut: '2000',
      amountOutDisplay: '0.002',
      fee: '0',
      feeBps: 0,
      priceImpact: 0,
      sufficient: true,
      network,
    },
  };
  const confirm = vi.fn<(build: SwapBuild) => Promise<void>>().mockResolvedValue();
  await render(
    <ShellProvider interface="desktop" config={OPEN_CONFIG}>
      <Review approval={approval} confirm={confirm} />
    </ShellProvider>
  );
  await expect.poll(async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    return document.querySelector<HTMLButtonElement>('#swap-confirm-button')?.disabled;
  }).toBe(false);
  const notice = document.querySelector('[role="alert"][data-tone="error"]');
  const value = [...document.querySelectorAll('span')].find(
    (span) => span.textContent === `${(bps / 100).toFixed(2)}%`
  )!;
  expect(value).toBeDefined();
  if (bps > 500) {
    expect(notice?.textContent).toBe(SLIPPAGE_MESSAGES.en.veryHigh.replace('{percent}', '10.00'));
    expect(value.closest('.text-pax-danger')).not.toBeNull();
    expect(document.querySelector('[data-shell-pinned]')?.contains(notice)).toBe(true);
    expect(notice!.compareDocumentPosition(document.getElementById('swap-confirm-button')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } else {
    expect(notice).toBeNull();
    expect(value.closest('.text-pax-danger')).toBeNull();
  }
  await act(async () => document.getElementById('swap-confirm-button')!.click());
  expect(confirm).toHaveBeenCalledOnce();
  expect(confirm.mock.calls[0][0].params.slippageBps).toBe(bps);
  expect(confirm.mock.calls[0][0].minimumOut).toBe(2000n * BigInt(10000 - bps) / 10000n);
});
