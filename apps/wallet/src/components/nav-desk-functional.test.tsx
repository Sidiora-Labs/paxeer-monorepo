// @vitest-environment jsdom
import { act, useLayoutEffect, useState, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { isShellRouteName, PAGE_RE } from '@/domains/shell';
import { announceRpcChanged, getActiveRpcUrl, PAXEER_CONFIG } from '@/lib/constants';
import { rootNetwork, virtualNetwork } from '@/lib/networks';
import { explorerUrl } from '@/lib/security/navigation';
import { currencyRatesRepository, preferencesRepository } from '@/platform/storage/repositories';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { PWAProvider } from '@/providers/PWAProvider';
import type { ContainerLike, RegistrationLike, WorkerLike } from '@/pwa/register';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShellCore } from '@/widgets/shell/useShell';
import type { ShellCore } from '@/widgets/shell/context';
import { ToastStack } from '@/widgets/shell/desktop/ToastStack';
import { DesktopFooter } from './nav/DesktopFooter';
import { DesktopHeader } from './nav/DesktopHeader';
import { NetworkControl } from './nav/NetworkControl';
import { PageLinks } from './nav/PageLinks';
import { UniversalHeader } from './nav/UniversalHeader';
import { UpdateBanner } from './pwa/PWAComponents';

const originalRpc = vi.hoisted(() => {
  const previous = process.env.NEXT_PUBLIC_PAXEER_RPC_URL;
  process.env.NEXT_PUBLIC_PAXEER_RPC_URL = 'https://rpc.example';
  return previous;
});

afterAll(() => {
  if (originalRpc === undefined) delete process.env.NEXT_PUBLIC_PAXEER_RPC_URL;
  else process.env.NEXT_PUBLIC_PAXEER_RPC_URL = originalRpc;
});

let current: ShellCore | null = null;
let view: Mounted | null = null;

function Probe() {
  const core = useShellCore();
  useLayoutEffect(() => {
    current = core;
  });
  return null;
}

function shell(): ShellCore {
  if (!current) throw new Error('Shell is not mounted');
  return current;
}

async function mountShell(children: ReactNode) {
  view = await mount(
    <ThemeProvider>
      <ShellProvider
        interface="desktop"
        config={{ hasRoute: isShellRouteName, hasPage: (_route, page) => PAGE_RE.test(page) }}
      >
        <Probe />
        {children}
        <ToastStack />
      </ShellProvider>
    </ThemeProvider>
  );
  return view;
}

async function press(selector: string) {
  const element = document.querySelector<HTMLElement>(selector);
  expect(element, selector).not.toBeNull();
  await act(async () => {
    element!.focus();
    element!.click();
  });
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/wallet/');
  document.documentElement.setAttribute('data-interface', 'desktop');
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  current = null;
  localStorage.clear();
  document.documentElement.removeAttribute('data-interface');
  window.history.replaceState(null, '', '/wallet/');
});

async function desktop_network_removal_outlives_the_popover_and_returns_focus() {
  const first = virtualNetwork(125000001, 'Virtual chain 1');
  const second = virtualNetwork(125000002, 'Virtual chain 2');
  preferencesRepository.update((preferences) => ({
    ...preferences,
    networks: [first, second],
    activeChainId: first.chainId,
  }));
  const mounted = await mountShell(<NetworkControl />);
  const anchor = mounted.query<HTMLButtonElement>('[data-network-control]')!;
  await press('[data-network-control]');
  expect(document.querySelectorAll('[data-chain-id]')).toHaveLength(3);
  await press('[aria-label="Remove Virtual chain 1"]');
  const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
  expect(dialog).not.toBeNull();
  expect(dialog.textContent).toContain('Remove Virtual chain 1?');
  expect(dialog.className).toContain('max-w-dialog-420');
  expect(document.querySelector('[data-overlay="popover"]')).toBeNull();
  expect(anchor.getAttribute('aria-expanded')).toBe('false');
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(document.activeElement?.textContent).toBe('Cancel');
  const buttons = Array.from(dialog.querySelectorAll('button'));
  expect(buttons.map((button) => button.textContent)).toEqual(['Cancel', 'Remove']);
  expect(buttons[1].className).toContain('text-pax-danger');
  expect(preferencesRepository.read().networks).toEqual([first, second]);
  await act(async () => {
    dialog.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(document.querySelector('[role="alertdialog"]')).toBe(dialog);
  await press('[data-overlay-action]');
  expect(preferencesRepository.read().networks).toEqual([second]);
  expect(preferencesRepository.read().activeChainId).toBe(rootNetwork().chainId);
  expect(getActiveRpcUrl()).toBe(PAXEER_CONFIG.rpcUrl);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(document.activeElement).toBe(anchor);
  expect(anchor.textContent).toBe(rootNetwork().name);
  await mounted.until(() => shell().location.overlay === null, 'removal overlay closed');
}

async function desktop_network_removal_cancel_keeps_saved_networks() {
  const network = virtualNetwork(125000001, 'Virtual chain 1');
  preferencesRepository.update((preferences) => ({ ...preferences, networks: [network] }));
  const mounted = await mountShell(<NetworkControl />);
  await press('[data-network-control]');
  await press('[aria-label="Remove Virtual chain 1"]');
  await press('[data-overlay-cancel]');
  expect(preferencesRepository.read().networks).toEqual([network]);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(document.activeElement).toBe(mounted.query('[data-network-control]'));
  await mounted.until(() => shell().location.overlay === null, 'removal cancelled');
}

async function desktop_network_selection_closes_without_queuing_a_toast() {
  const network = virtualNetwork(125000001, 'Virtual chain 1');
  preferencesRepository.update((preferences) => ({ ...preferences, networks: [network] }));
  const mounted = await mountShell(<NetworkControl />);
  await press('[data-network-control]');
  await press(`[data-chain-id="${network.chainId}"] button`);
  const anchor = mounted.query('[data-network-control]')!;
  expect(preferencesRepository.read().activeChainId).toBe(network.chainId);
  expect(getActiveRpcUrl()).toBe(network.rpcUrl);
  expect(anchor.textContent).toBe(network.name);
  expect(anchor.getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('[data-overlay="popover"]')).toBeNull();
  expect(document.activeElement).toBe(anchor);
  expect(document.body.textContent).not.toContain('Network switched');
  expect(document.querySelector('[data-toast]')).toBeNull();
  await mounted.unmount();
  view = null;
  const restarted = await mountShell(<NetworkControl />);
  expect(restarted.text('[data-network-control]')).toBe(network.name);
}

async function desktop_brand_returns_to_wallet_root_inside_the_document() {
  const mounted = await mountShell(<DesktopHeader />);
  await act(async () => shell().push({ name: 'token-detail', token: 'pax' }));
  await act(async () => shell().switchTab('transactions'));
  const body = document.body;
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  await act(async () => {
    mounted.query('[data-brand]')!.dispatchEvent(click);
  });
  expect(click.defaultPrevented).toBe(true);
  expect(document.body).toBe(body);
  await mounted.until(
    () => shell().location.tab === 'portfolio' && shell().location.stack.length === 1,
    'wallet root shown'
  );
  expect(shell().location.tab).toBe('portfolio');
  expect(shell().location.stack).toHaveLength(1);
  expect(window.location.pathname).toBe('/wallet/');
  expect(window.location.search).toBe('');
}

async function desktop_brand_preserves_modified_clicks() {
  const mounted = await mountShell(<DesktopHeader />);
  await act(async () => shell().switchTab('transactions'));
  for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey'] as const) {
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true });
    let preventedByBrand = true;
    const preventDocumentNavigation = (event: MouseEvent) => {
      preventedByBrand = event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener('click', preventDocumentNavigation, { once: true });
    await act(async () => {
      mounted.query('[data-brand]')!.dispatchEvent(click);
    });
    expect(preventedByBrand).toBe(false);
    expect(shell().location.tab).toBe('transactions');
  }
  expect(mounted.query('[data-brand]')!.getAttribute('href')).toBe('/wallet/');
}

async function desktop_brand_uses_the_shell_discard_question() {
  const mounted = await mountShell(<DesktopHeader />);
  await act(async () => shell().openSheet({ name: 'send' }));
  const sheetId = shell().location.sheets.at(-1)![0].id;
  await act(async () => shell().setDirtyFor(sheetId, true));
  await press('[data-brand]');
  expect(shell().location.overlay).toBe('discard');
  expect(shell().location.sheets.at(-1)![0].id).toBe(sheetId);
  await act(async () => shell().resolveDiscard(false));
  await mounted.until(() => shell().location.overlay === null, 'discard declined');
  expect(shell().location.sheets.at(-1)![0].id).toBe(sheetId);
  await press('[data-brand]');
  expect(shell().location.overlay).toBe('discard');
  await act(async () => shell().resolveDiscard(true));
  await mounted.until(() => shell().location.sheets.length === 0, 'discard accepted');
  expect(shell().location.tab).toBe('portfolio');
  expect(shell().location.stack).toHaveLength(1);
}

async function desktop_sheet_pages_keep_the_return_tab_underlined() {
  const mounted = await mountShell(<PageLinks />);
  expect(mounted.query('[data-page-link="portfolio"]')!.getAttribute('aria-current')).toBe('page');
  for (const name of ['send', 'settings'] as const) {
    await act(async () => shell().openSheet({ name }));
    const link = mounted.query('[data-page-link="portfolio"]')!;
    expect(link.getAttribute('aria-current')).toBe('true');
    expect(link.hasAttribute('data-current')).toBe(true);
    expect(link.querySelector('[data-page-link-underline]')!.className).toContain(
      'bg-pax-action-text'
    );
    expect(mounted.all('[aria-current]')).toHaveLength(1);
    await press('[data-page-link="transactions"]');
    expect(mounted.query('[data-page-link="transactions"]')!.getAttribute('aria-current')).toBe(
      'page'
    );
    await press('[data-page-link="portfolio"]');
  }
  await press('[data-page-link="transactions"]');
  await act(async () => shell().openSheet({ name: 'settings' }));
  expect(mounted.query('[data-page-link="transactions"]')!.getAttribute('aria-current')).toBe(
    'true'
  );
}

async function desktop_footer_uses_the_active_network_explorer() {
  const network = virtualNetwork(125000001, 'Virtual chain 1');
  preferencesRepository.update((preferences) => ({ ...preferences, networks: [network] }));
  const mounted = await mountShell(
    <>
      <NetworkControl />
      <DesktopFooter />
    </>
  );
  const rootLink = mounted.query<HTMLAnchorElement>('[data-footer-link="explorer"]')!;
  expect(rootLink.href).toBe(explorerUrl('', rootNetwork()));
  expect(rootLink.target).toBe('_blank');
  expect(rootLink.rel).toBe('noopener noreferrer');
  await mounted.click('[data-network-control]');
  await press(`[data-chain-id="${network.chainId}"] button`);
  const link = mounted.query<HTMLAnchorElement>('[data-footer-link="explorer"]')!;
  expect(link.href).toBe(explorerUrl('', network));
  expect(new URL(link.href).origin).toBe(new URL(PAXEER_CONFIG.explorerBase).origin);
  expect(new URL(link.href).origin).not.toBe(window.location.origin);
  expect(mounted.text('[data-footer-network]')).toBe(network.name);
  expect(explorerUrl('', { ...network, explorerUrl: '' })).toBeNull();
  await act(async () => {
    preferencesRepository.update((preferences) => ({
      ...preferences,
      networks: [{ ...network, explorerUrl: `${network.explorerUrl}?view=chain` }],
    }));
    announceRpcChanged();
  });
  expect(mounted.query('[data-footer-link="explorer"]')).toBeNull();
}

async function universal_header_runs_the_supplied_back_action() {
  view = await mount(
    <UniversalHeader title="Wallet" onBack={() => window.history.pushState(null, '', '/wallet/')} />
  );
  window.history.replaceState(null, '', '/wallet/?screen=settings');
  await view.click('button[aria-label="Back"]');
  expect(window.location.search).toBe('');
}

test(
  desktop_network_removal_outlives_the_popover_and_returns_focus.name,
  desktop_network_removal_outlives_the_popover_and_returns_focus
);
test(
  desktop_network_removal_cancel_keeps_saved_networks.name,
  desktop_network_removal_cancel_keeps_saved_networks
);
test(
  desktop_network_selection_closes_without_queuing_a_toast.name,
  desktop_network_selection_closes_without_queuing_a_toast
);
test(
  desktop_brand_returns_to_wallet_root_inside_the_document.name,
  desktop_brand_returns_to_wallet_root_inside_the_document
);
test(desktop_brand_preserves_modified_clicks.name, desktop_brand_preserves_modified_clicks);
test(
  desktop_brand_uses_the_shell_discard_question.name,
  desktop_brand_uses_the_shell_discard_question
);
test(
  desktop_sheet_pages_keep_the_return_tab_underlined.name,
  desktop_sheet_pages_keep_the_return_tab_underlined
);
test(
  desktop_footer_uses_the_active_network_explorer.name,
  desktop_footer_uses_the_active_network_explorer
);
test(
  universal_header_runs_the_supplied_back_action.name,
  universal_header_runs_the_supplied_back_action
);

async function desktop_footer_restart_activates_the_waiting_service_worker() {
  const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  const messages: unknown[] = [];
  const active = Object.assign(new EventTarget(), {
    state: 'activated',
    scriptURL: new URL('/wallet/sw.js', window.location.origin).href,
    postMessage: vi.fn<WorkerLike['postMessage']>(),
  }) satisfies WorkerLike;
  const waiting = Object.assign(new EventTarget(), {
    state: 'installed',
    scriptURL: new URL('/wallet/sw.js', window.location.origin).href,
    postMessage(message: unknown) {
      messages.push(message);
    },
  }) satisfies WorkerLike;
  const registration = Object.assign(new EventTarget(), {
    scope: new URL('/wallet/', window.location.origin).href,
    active,
    waiting,
    installing: null,
    update: vi.fn<RegistrationLike['update']>(async () => undefined),
    unregister: vi.fn<RegistrationLike['unregister']>(async () => true),
  }) satisfies RegistrationLike;
  const container = Object.assign(new EventTarget(), {
    controller: active,
    register: vi.fn<ContainerLike['register']>(async () => registration),
    getRegistrations: vi.fn<ContainerLike['getRegistrations']>(async () => [registration]),
  }) satisfies ContainerLike;
  vi.useFakeTimers();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubGlobal('matchMedia', (media: string) =>
    Object.assign(new EventTarget(), {
      matches: false,
      media,
      onchange: null,
      addListener() {},
      removeListener() {},
    })
  );
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  currencyRatesRepository.write({ base: 'USD', rates: { USD: 1 }, fetchedAt: Date.now() });
  let showUpdateBanner: () => void;
  function FooterWithUpdate() {
    const [showBanner, setShowBanner] = useState(false);
    useLayoutEffect(() => {
      showUpdateBanner = () => setShowBanner(true);
    }, []);
    return (
      <>
        <DesktopFooter />
        {showBanner && <UpdateBanner />}
      </>
    );
  }
  try {
    const mounted = await mountShell(
      <LocaleProvider>
        <PWAProvider>
          <FooterWithUpdate />
        </PWAProvider>
      </LocaleProvider>
    );
    const footer = mounted.query('footer')!;
    expect(footer.querySelector('[data-footer-update]')).toBeNull();
    expect(
      Array.from(footer.querySelectorAll('button')).find((button) => button.textContent === 'Restart')
    ).toBeUndefined();
    await act(async () => showUpdateBanner());
    const status = mounted.query('[data-pwa-update][role="status"]')!;
    expect(status).not.toBeNull();
    expect(mounted.all('[data-pwa-update][role="status"]')).toHaveLength(1);
    const restart = Array.from(status.querySelectorAll('button')).find(
      (button) => button.textContent === 'Restart'
    );
    expect(restart).toBeDefined();
    expect(container.getRegistrations).toHaveBeenCalledOnce();
    expect(container.register).toHaveBeenCalledExactlyOnceWith('/wallet/sw.js', {
      scope: '/wallet/',
      updateViaCache: 'none',
    });
    expect(registration.unregister).not.toHaveBeenCalled();
    expect(footer.querySelector('[data-footer-update]')).toBeNull();
    expect(status.textContent).toBe('Update readyRestart');
    restart!.focus();
    expect(document.activeElement).toBe(restart);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200);
    });
    expect(footer.contains(restart!)).toBe(true);
    expect(status.contains(restart!)).toBe(true);
    expect(restart!.textContent).toBe('Restart');
    expect(restart!.disabled).toBe(false);
    expect(messages).toEqual([]);
    await act(async () => restart!.click());
    expect(messages).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(active.postMessage).not.toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  } finally {
    await view?.unmount();
    view = null;
    if (originalServiceWorker) {
      Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
    } else {
      Reflect.deleteProperty(navigator, 'serviceWorker');
    }
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
}

test(
  desktop_footer_restart_activates_the_waiting_service_worker.name,
  desktop_footer_restart_activates_the_waiting_service_worker
);
