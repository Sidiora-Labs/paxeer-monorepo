// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ShellHeader } from '@/components/nav/ShellHeader';
import { queryKeys } from '@/lib/queries/keys';
import { scopedQueryKey } from '@/lib/queries/scope';
import { selectedWalletChainId } from '@/lib/wallet-read-contract';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { FrameContext } from '@/widgets/shell/context';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { registryConfig } from '@/widgets/shell/registerShellRoute';
import { useShellChrome } from '@/widgets/shell/useShell';
import { DiscoverWidget } from './shell-route';
import { setDiscoverCategory } from './discoverTokens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

function Header() {
  const chrome = useShellChrome();
  const header = chrome.headers['root:discover'];
  return header ? <ShellHeader {...header} /> : null;
}

function DiscoverFrame() {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <FrameContext.Provider
      value={{
        id: 'root:discover',
        kind: 'tab-root',
        isTop: true,
        sheetId: null,
        route: { name: 'discover' },
        scrollRef,
      }}
    >
      <div data-frame-id="root:discover">
        <Header />
        <div ref={scrollRef} data-shell-frame="">
          <DiscoverWidget />
        </div>
      </div>
    </FrameContext.Provider>
  );
}

beforeEach(async () => {
  window.history.replaceState(null, '', '/wallet/?screen=discover');
  setDiscoverCategory('trending');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(queryKeys.rankings('trending', 20), []);
  client.setQueryData(scopedQueryKey(['discover', selectedWalletChainId(), 'trending']), {
    source: 'ranking',
    items: [],
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LocaleProvider>
          <ShellProvider config={registryConfig} interface="phone">
            <DiscoverFrame />
          </ShellProvider>
        </LocaleProvider>
      </QueryClientProvider>
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setDiscoverCategory('trending');
  window.history.replaceState(null, '', '/wallet/');
});

test.each([false, true])(
  'Apps clears the measured search header on every press (reduced motion: %s)',
  async (reducedMotion) => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reducedMotion })));
    const scroller = container.querySelector<HTMLDivElement>('[data-shell-frame]')!;
    const header = container.querySelector<HTMLElement>('header[data-shell-header]')!;
    const title = Array.from(container.querySelectorAll('h2')).find(
      (heading) => heading.textContent === 'Apps'
    )!;
    const section = title.parentElement!.parentElement!.parentElement!;
    const chip = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Apps'
    )!;
    section.style.marginTop = '24px';
    scroller.scrollTop = 120;
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 30, 412, 839));
    vi.spyOn(section, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 800, 412, 44));
    const measure = vi
      .spyOn(header, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 30, 412, 164));
    const scrollTo = vi.fn();
    scroller.scrollTo = scrollTo;

    await act(async () => chip.click());
    expect(scrollTo).toHaveBeenLastCalledWith({
      top: 702,
      behavior: reducedMotion ? 'instant' : 'smooth',
    });

    measure.mockReturnValue(new DOMRect(0, 30, 412, 112));
    await act(async () => chip.click());
    expect(scrollTo).toHaveBeenLastCalledWith({
      top: 754,
      behavior: reducedMotion ? 'instant' : 'smooth',
    });
    expect(measure).toHaveBeenCalledTimes(2);
  }
);
