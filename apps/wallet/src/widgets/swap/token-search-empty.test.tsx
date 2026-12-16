// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { en } from '@/lib/locale/messages';
import { TOKEN_SEARCH_EMPTY_MESSAGES } from '@/lib/locale/token-search-empty-messages';
import { SWAP_TOKENS } from '@/lib/swap';
import { TokenChooserSheet } from './TokenChooserSheet';
import { SWAP_FORM_WORDS } from './swapButtonState';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
let props: ComponentProps<typeof TokenChooserSheet>;

function LocaleSwitch() {
  const { setLocale } = useLocale();
  return <button onClick={() => setLocale('es')}>Español</button>;
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  document.documentElement.setAttribute('data-interface', 'desktop');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  props = {
    open: true,
    side: 'receive',
    tokens: SWAP_TOKENS,
    loading: false,
    error: null,
    selected: SWAP_TOKENS[0],
    account: undefined,
    online: true,
    onPick: vi.fn(),
    onRetry: vi.fn(),
    onClose: vi.fn(),
  };
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-interface');
  vi.useRealTimers();
});

async function render() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LocaleProvider>
          <MotionConfig reducedMotion="always">
            <LocaleSwitch />
            <TokenChooserSheet {...props} />
          </MotionConfig>
        </LocaleProvider>
      </QueryClientProvider>
    );
  });
}

async function search(query: string) {
  const input = document.querySelector<HTMLInputElement>('#pax-swap-token-search')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTime(250));
}

function emptyTitle() {
  return document.querySelector('[data-role="empty-title"]');
}

for (const side of ['pay', 'receive'] as const) {
  test(`${side} search without a match shows No tokens found`, async () => {
    props.side = side;
    await render();
    expect(document.querySelectorAll('button[aria-current]').length).toBeGreaterThan(0);
    await search('zzzz');
    expect(emptyTitle()?.textContent).toBe('No tokens found');
    expect(document.querySelector('[role="note"]')).toBeNull();
    await search('PAX');
    expect(emptyTitle()).toBeNull();
  });

  test(`${side} search without a match stays below the error notice with retry`, async () => {
    props.side = side;
    props.error = new Error('Token list unavailable');
    await render();
    await search('zzzz');
    const notice = document.querySelector('[role="note"]')!;
    expect(notice.textContent).toContain(
      side === 'pay' ? SWAP_FORM_WORDS.heldTokensFailed : SWAP_FORM_WORDS.moreTokensFailed
    );
    expect(emptyTitle()?.textContent).toBe('No tokens found');
    expect(
      notice.compareDocumentPosition(emptyTitle()!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    const retry = notice.querySelector('button')!;
    expect(retry.textContent).toBe(en.common.retry);
    await act(async () => retry.click());
    expect(props.onRetry).toHaveBeenCalledOnce();
  });
}

test('a blank query keeps the empty held-token copy when there is no error', async () => {
  props.tokens = [];
  await render();
  expect(emptyTitle()?.textContent).toBe(en.swap.noTokens);
  await search('   ');
  expect(emptyTitle()?.textContent).toBe(en.swap.noTokens);
  props.error = new Error('Token list unavailable');
  await render();
  expect(emptyTitle()).toBeNull();
});

test('an unmatched query waits for loading to finish', async () => {
  props.loading = true;
  await render();
  await search('zzzz');
  expect(emptyTitle()).toBeNull();
  props.loading = false;
  await render();
  expect(emptyTitle()?.textContent).toBe('No tokens found');
});

test('an unmatched query follows the active Spanish locale', async () => {
  await render();
  await search('zzzz');
  expect(emptyTitle()?.textContent).toBe('No tokens found');
  await act(async () => host.querySelector('button')!.click());
  expect(emptyTitle()?.textContent).toBe(TOKEN_SEARCH_EMPTY_MESSAGES.es.noTokensFound);
  expect(emptyTitle()?.textContent).toBe('No se encontraron tokens');
});
