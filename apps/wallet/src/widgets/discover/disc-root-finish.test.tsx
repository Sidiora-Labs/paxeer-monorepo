// @vitest-environment jsdom
import { createServer } from 'node:net';
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ethers } from 'ethers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ShellHeader } from '@/components/nav/ShellHeader';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { preferencesRepository } from '@/platform/storage/repositories';
import { getMessages } from '@/lib/locale/messages';
import { queryKeys } from '@/lib/queries/keys';
import { scopedQueryKey } from '@/lib/queries/scope';
import { selectedWalletChainId } from '@/lib/wallet-read-contract';
import { FrameContext, type ShellApi } from '@/widgets/shell/context';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShell, useShellChrome } from '@/widgets/shell/useShell';
import { registryConfig } from '@/widgets/shell/registerShellRoute';
import { collectPaletteItems } from '@/widgets/shell/desktop/palette/registry';
import '@/widgets/pns/shell-route';
import { takePnsQuery } from '@/widgets/pns/handoff';
import { PnsController } from '@/widgets/pns/pnsRegistration';
import { DiscoverWidget } from './shell-route';
import { DiscoverCarousel } from './DiscoverCarousel';
import { FeaturedCard, useOpenApp } from './DiscoverParts';
import {
  NameResult,
  NameSearchStatus,
  addRecentSearch,
  clearRecentSearches,
  recentSearchesRepository,
} from './DiscoverSearch';
import { DISCOVER_APPS, DISCOVER_MESSAGES, FEATURED_APPS, BANNER_SLIDES } from './discoverApps';
import { DISCOVER_CATEGORIES } from './discoverTokens';
import { AppCard, AppRow } from './RankedTokenList';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null;
let container: HTMLDivElement;
let client: QueryClient;
let api: ShellApi | null;
let destinations: string[];
let setLanguage: ReturnType<typeof useLocale>['setLocale'] | null;

function Probe() {
  const shell = useShell();
  const locale = useLocale();
  const chrome = useShellChrome();
  useLayoutEffect(() => {
    api = shell;
    setLanguage = locale.setLocale;
  });
  const header = chrome.headers['root:discover'];
  return <div data-header-label="">{header && <ShellHeader {...header} />}</div>;
}

async function render(children: ReactNode, iface: 'phone' | 'desktop' = 'phone') {
  await act(async () => {
    root ??= createRoot(container);
    root.render(
      <LocaleProvider>
        <QueryClientProvider client={client}>
          <ShellProvider
            config={registryConfig}
            interface={iface}
            routerPush={(path) => destinations.push(path)}
          >
            <FrameContext.Provider
              value={{
                id: 'root:discover',
                kind: 'tab-root',
                isTop: true,
                sheetId: null,
                route: { name: 'discover' },
                scrollRef: { current: null },
              }}
            >
              <Probe />
              {children}
            </FrameContext.Provider>
          </ShellProvider>
        </QueryClientProvider>
      </LocaleProvider>
    );
  });
}

function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = container.querySelector<T>(selector);
  if (!found) throw new Error(`Missing Discover element: ${selector}`);
  return found;
}

async function click(selector: string) {
  await act(async () => element(selector).click());
}

async function waitForText(text: string) {
  const deadline = Date.now() + 4000;
  while (!container.textContent?.includes(text) && Date.now() < deadline)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  expect(container.textContent).toContain(text);
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/?screen=discover');
  preferencesRepository.remove();
  clearRecentSearches();
  takePnsQuery();
  root = null;
  api = null;
  destinations = [];
  setLanguage = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  for (const category of DISCOVER_CATEGORIES) {
    for (const limit of [20, 50])
      client.setQueryData(queryKeys.rankings(category.value, limit), []);
    client.setQueryData(scopedQueryKey(['discover', selectedWalletChainId(), category.value]), {
      source: 'ranking',
      items: [],
    });
  }
});

afterEach(async () => {
  await act(async () => root?.unmount());
  client.clear();
  container.remove();
  clearRecentSearches();
  preferencesRepository.remove();
  window.history.replaceState(null, '', '/wallet/');
});

function AppEntries({ id }: { id: string }) {
  const open = useOpenApp();
  const app = DISCOVER_APPS.find((entry) => entry.id === id);
  if (!app) throw new Error('Discover app is missing');
  return (
    <>
      <ul>
        <AppRow app={app} onOpen={open} />
      </ul>
      <AppCard app={app} onOpen={open} />
      <FeaturedCard app={app} index={0} count={1} onOpen={open} />
    </>
  );
}

async function every_names_entry_hands_focus_to_register() {
  for (const iface of ['phone', 'desktop'] as const) {
    for (const entry of [0, 1, 2]) {
      await act(async () => root?.unmount());
      root = null;
      window.history.replaceState(null, '', '/wallet/?screen=discover');
      await render(<AppEntries id="names" />, iface);
      const buttons = [...container.querySelectorAll<HTMLButtonElement>('button')];
      expect(buttons).toHaveLength(3);
      expect(api?.location.stack).toEqual([{ name: 'discover' }]);
      await act(async () => buttons[entry].click());
      expect(takePnsQuery()).toEqual({ query: '', focus: true });
      expect(api?.location.stack).toEqual([{ name: 'discover' }, { name: 'pns' }]);
    }
  }
}
test(every_names_entry_hands_focus_to_register.name, every_names_entry_hands_focus_to_register);

async function launchpad_entries_open_the_wallet_surface_through_the_shell() {
  await render(<AppEntries id="surface-launchpad" />);
  const buttons = [...container.querySelectorAll<HTMLButtonElement>('button')];
  expect(buttons).toHaveLength(3);
  for (const button of buttons) {
    expect(button.querySelector('.lucide-external-link')).toBeNull();
    await act(async () => button.click());
  }
  expect(destinations).toEqual(Array(3).fill('/surfaces/launchpad'));
}
test(
  launchpad_entries_open_the_wallet_surface_through_the_shell.name,
  launchpad_entries_open_the_wallet_surface_through_the_shell
);

async function recent_searches_survive_reimport_and_clear_removes_device_history() {
  for (const query of ['Amber', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', ' amber '])
    addRecentSearch(query);
  const expected = ['amber', 'Fir', 'Elm', 'Dogwood', 'Cedar'];
  expect(recentSearchesRepository.read()).toEqual(expected);
  vi.resetModules();
  const reloaded = await import('./DiscoverSearch');
  function ReloadedRecents() {
    return <output data-recents="">{reloaded.useRecentSearches().join(',')}</output>;
  }
  await render(<ReloadedRecents />);
  expect(element('[data-recents]').textContent).toBe(expected.join(','));
  await act(async () => reloaded.clearRecentSearches());
  expect(element('[data-recents]').textContent).toBe('');
  expect(reloaded.recentSearchesRepository.read()).toEqual([]);
  expect(
    window.localStorage.getItem(reloaded.recentSearchesRepository.registration.key)
  ).toBeNull();
}
test(
  recent_searches_survive_reimport_and_clear_removes_device_history.name,
  recent_searches_survive_reimport_and_clear_removes_device_history
);

async function carousel_slides_share_a_stretch_track_and_clip_their_own_content() {
  await render(<DiscoverCarousel autoPlayMs={0} />);
  const track = element('[data-ui="carousel"]');
  expect(track.className).toContain('items-stretch');
  const slides = [...track.children];
  expect(slides).toHaveLength(FEATURED_APPS.length + BANNER_SLIDES.length);
  for (const slide of slides) {
    expect(slide.className).toContain('min-h-card-featured');
    expect(slide.className).toContain('overflow-hidden');
  }
  for (const card of track.querySelectorAll('button')) {
    expect(card.className).toContain('p-4');
    expect(card.className).toContain('overflow-hidden');
    expect(card.querySelector('.truncate')).toBeNull();
    expect(card.textContent).toContain('Open');
  }
  for (const image of track.querySelectorAll('img')) {
    if (image.parentElement?.getAttribute('aria-roledescription') === 'slide')
      expect(image.className).toContain('absolute');
  }
  const host = element('[data-discover-autoplay]');
  await act(async () => host.dispatchEvent(new Event('touchstart', { bubbles: true })));
  expect(host.dataset.discoverAutoplay).toBe('paused');
  await act(async () => track.querySelector('button')!.focus());
  await act(async () => host.dispatchEvent(new Event('touchcancel', { bubbles: true })));
  expect(host.dataset.discoverAutoplay).toBe('paused');
  await act(async () => (document.activeElement as HTMLElement).blur());
  expect(host.dataset.discoverAutoplay).toBe(document.hidden ? 'paused' : 'playing');
}
test(
  carousel_slides_share_a_stretch_track_and_clip_their_own_content.name,
  carousel_slides_share_a_stretch_track_and_clip_their_own_content
);

async function name_statuses_use_the_shared_status_roles_and_local_wording() {
  await render(
    <>
      <NameSearchStatus label="alice" state="taken" />
      <NameSearchStatus label="bob" state="available" price={ethers.parseEther('1')} />
    </>
  );
  const statuses = [...container.querySelectorAll('[data-ui="status-pill"]')];
  expect(statuses).toHaveLength(2);
  expect(statuses[0].textContent).toBe('alice.pax is taken');
  expect(statuses[0].className).toContain('text-pax-warning');
  expect(statuses[1].textContent).toBe('Available · 1 PAX');
  expect(statuses[1].className).toContain('text-pax-success');
  await act(async () => setLanguage!('es'));
  expect(statuses[0].textContent).toBe(DISCOVER_MESSAGES.es.taken.replace('{name}', 'alice'));
  expect(statuses[1].textContent).toBe(DISCOVER_MESSAGES.es.available.replace('{price}', '1'));
}
test(
  name_statuses_use_the_shared_status_roles_and_local_wording.name,
  name_statuses_use_the_shared_status_roles_and_local_wording
);

async function unavailable_name_service_offers_a_real_retry() {
  const socket = createServer();
  await new Promise<void>((resolve) => socket.listen(0, resolve));
  const address = socket.address();
  if (!address || typeof address === 'string') throw new Error('A TCP address is required');
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve()))
  );
  const hostname = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  const url = new URL(`http://${hostname}:${address.port}`);
  const provider = new ethers.JsonRpcProvider(url.toString(), 125, {
    staticNetwork: true,
    batchMaxCount: 1,
  });
  const controller = new PnsController(provider, {
    controller: ethers.ZeroAddress,
    publicResolver: ethers.ZeroAddress,
  });
  try {
    await render(
      <ul>
        <NameResult
          label="alice"
          online
          client={controller}
          onOpen={(name) => destinations.push(name)}
        />
      </ul>
    );
    await waitForText('Name service unavailable');
    expect(element('[data-ui="status-pill"]').className).toContain('text-pax-danger');
    const retry = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Try again'
    );
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(container.textContent).toContain('Checking…');
    await waitForText('Name service unavailable');
    expect(destinations).toEqual([]);
  } finally {
    provider.destroy();
  }
}
test(
  unavailable_name_service_offers_a_real_retry.name,
  unavailable_name_service_offers_a_real_retry
);

async function discover_headers_search_and_palette_follow_the_selected_language() {
  await render(<DiscoverWidget />, 'desktop');
  await act(async () => setLanguage!('es'));
  expect(container.textContent).toContain(DISCOVER_MESSAGES.es.rankings);
  expect(
    element(`[data-header-label] button[aria-label="${getMessages('es').settings.viewOnExplorer}"]`)
  ).toBeDefined();
  await act(async () => element<HTMLInputElement>('#discover-search').focus());
  await act(async () => addRecentSearch('Amber'));
  expect(container.textContent).toContain(DISCOVER_MESSAGES.es.recent);
  expect(container.textContent).toContain(DISCOVER_MESSAGES.es.trending);
  const items = collectPaletteItems().filter((item) => item.source === 'discover');
  expect(items.find((item) => item.id === 'token-rankings')?.title).toBe(
    DISCOVER_MESSAGES.es.rankings
  );
  const explorer = items.find((item) => item.id === 'explorer');
  expect(explorer?.title).toBe(getMessages('es').settings.viewOnExplorer);
  expect(explorer?.hint).toBe(DISCOVER_MESSAGES.es.explorerHint);
  expect(explorer?.icon).toBeDefined();
  await click('[data-ui="section-action"]');
  expect(container.textContent).not.toContain(DISCOVER_MESSAGES.es.recent);
}
test(
  discover_headers_search_and_palette_follow_the_selected_language.name,
  discover_headers_search_and_palette_follow_the_selected_language
);
