// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { getActiveRpcUrl, PAXEER_CONFIG } from '@/lib/constants';
import { rootNetwork, virtualNetwork, type Network } from '@/lib/networks';
import { getMessages } from '@/lib/locale/messages';
import { getPriorityMessages } from '@/lib/locale/priority-messages';
import { PRICE_ALERT_MESSAGES } from '@/lib/locale/additional-messages';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import {
  preferencesRepository,
  currencyRatesRepository,
  recentRecipientsRepository,
} from '@/platform/storage/repositories';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { PWAProvider } from '@/providers/PWAProvider';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { WalletProvider } from '@/wallet/WalletProvider';
import { SecurityCaseTree, type SecurityCaseApi } from '@/widgets/security/security.case';
import { SettingsWidget } from './SettingsWidget';
import { NetworkPage } from './pages/NetworkPage';
import { RpcPage } from './pages/RpcPage';
import { AdvancedPage } from './pages/AdvancedPage';
import { AboutPage } from './pages/AboutPage';
import {
  NotificationsPage,
  PushNotificationSwitch,
  settlePushSubscription,
  pushFailureFeedback,
} from './pages/NotificationsPage';
import { PushRegistrationError, subscribeToPush } from '@/lib/push';
import { SETTINGS_INDEX } from './settingsIndex';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import { settingsWording } from './wording';

vi.hoisted(() => {
  vi.stubEnv('NEXT_PUBLIC_PAXEER_RPC_URL', 'https://rpc.example');
  vi.stubEnv('NEXT_PUBLIC_CHAIN_ID', '125');
  vi.stubEnv('NEXT_PUBLIC_EXPLORER_BASE', 'https://explorer.example');
});

// Supply jsdom's missing browser media-query API using CSS evaluation.
class CssMediaQueryList extends EventTarget implements MediaQueryList {
  onchange: MediaQueryList['onchange'] = null;

  constructor(readonly media: string) {
    super();
  }

  get matches(): boolean {
    const style = document.createElement('style');
    const probe = document.createElement('div');
    probe.id = 'settings-media-query-probe';
    style.textContent = `#${probe.id} { position: static; } @media ${this.media} { #${probe.id} { position: fixed; } }`;
    document.head.appendChild(style);
    document.body.appendChild(probe);
    try {
      return window.getComputedStyle(probe).position === 'fixed';
    } finally {
      probe.remove();
      style.remove();
    }
  }

  addListener(listener: (this: MediaQueryList, event: MediaQueryListEvent) => void): void {
    this.addEventListener('change', listener as EventListener);
  }

  removeListener(listener: (this: MediaQueryList, event: MediaQueryListEvent) => void): void {
    this.removeEventListener('change', listener as EventListener);
  }
}

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');

beforeEach(() => {
  localStorage.clear();
  currencyRatesRepository.write({ base: 'USD', rates: { USD: 1 }, fetchedAt: Date.now() });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => new CssMediaQueryList(query),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia);
  else Reflect.deleteProperty(window, 'matchMedia');
});

afterAll(() => vi.unstubAllEnvs());

const messages = getMessages('en');
const priorityMessages = getPriorityMessages('en');
const switcher = 'section[aria-label="Wallet networks"]';
const customRpcInput = 'input[type="url"]';

function providers(node: ReactNode) {
  return (
    <WalletProvider config={null} identity={null}>
      <LocaleProvider>
        <ThemeProvider>
          <PWAProvider>{node}</PWAProvider>
        </ThemeProvider>
      </LocaleProvider>
    </WalletProvider>
  );
}

async function mountSettings(hasPage: (slug: string) => boolean = (slug) => slug !== 'security') {
  const pages: string[] = [];
  const view = await mount(
    providers(<SettingsWidget hasPage={hasPage} onOpenPage={(slug) => pages.push(slug)} />)
  );
  return { view, pages };
}

async function mountNetworkPage() {
  const pages: string[] = [];
  const view = await mount(providers(<NetworkPage onOpenPage={(slug) => pages.push(slug)} />));
  expect(view.text('h2')).toBe(messages.settings.networkRpc);
  expect(view.query(switcher)).not.toBeNull();
  return { view, pages };
}

async function clickButton(view: Mounted, label: string) {
  const button = view
    .all<HTMLButtonElement>('button')
    .find((entry) => entry.textContent?.includes(label));
  expect(button, `button containing ${label}`).toBeDefined();
  button!.setAttribute('data-settings-action', 'target');
  try {
    await view.click('[data-settings-action="target"]');
  } finally {
    button!.removeAttribute('data-settings-action');
  }
}

/** The remove dialog portals into the document body, outside the mounted container. */
async function confirmRemove(view: Mounted, name: string) {
  await view.click(`[aria-label="Remove ${name}"]`);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  expect(dialog, 'remove dialog').not.toBeNull();
  expect(dialog!.textContent).toContain(`Remove ${name}?`);
  const remove = Array.from(dialog!.querySelectorAll<HTMLButtonElement>('button')).find(
    (entry) => entry.textContent?.trim() === 'Remove'
  );
  expect(remove, 'Remove button').toBeDefined();
  await act(async () => {
    remove!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await view.until(
    () => document.querySelector(`[aria-label="Remove ${name}"]`) === null,
    `${name} removed`
  );
}

function expectNetworkCard(view: Mounted, network: Network) {
  const card = view.query(switcher)?.previousElementSibling;
  expect(card).not.toBeNull();
  const text = card!.textContent ?? '';
  const order = [messages.settings.network, network.name, 'Chain ID', String(network.chainId)].map(
    (part) => text.indexOf(part)
  );
  expect(
    order.every((index) => index >= 0),
    `card ${text}`
  ).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  const rpcRow = view.query(switcher)?.nextElementSibling;
  expect(rpcRow?.querySelector('button')?.textContent).toContain(messages.settings.customRpc);
}

function chainIdResponse(chainId: number, id: string | number = 1) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: `0x${chainId.toString(16)}` }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

async function settings_network_view_adds_switches_removes_and_persists_virtual_networks() {
  const first = virtualNetwork(125000001, 'Virtual chain 1');
  const second = virtualNetwork(125000002, 'Virtual chain 2');
  const fetchChainId = vi.fn(async (url: string, init: RequestInit) => {
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_chainId',
      params: [],
    });
    if (url === first.rpcUrl) return chainIdResponse(first.chainId);
    if (url === second.rpcUrl) return chainIdResponse(second.chainId);
    throw new Error(`Unexpected RPC URL: ${url}`);
  });
  vi.stubGlobal('fetch', fetchChainId);
  let { view, pages } = await mountNetworkPage();
  try {
    expectNetworkCard(view, rootNetwork());
    await clickButton(view, messages.settings.customRpc);
    expect(pages).toEqual(['network/rpc']);
    expect(getActiveRpcUrl()).toBe(PAXEER_CONFIG.rpcUrl);

    await view.type('#virtual-chain-id', '1');
    await view.click(`${switcher} button[type="submit"]`);
    await view.until(() => view.query('[data-chain-id="125000001"]') !== null);
    expect(preferencesRepository.read().networks).toEqual([first]);
    expect(getActiveRpcUrl()).toBe(PAXEER_CONFIG.rpcUrl);
    await view.click('[data-chain-id="125000001"] button');
    expect(preferencesRepository.read().activeChainId).toBe(first.chainId);
    expect(getActiveRpcUrl()).toBe(first.rpcUrl);
    expectNetworkCard(view, first);

    await view.type('#virtual-chain-id', second.explorerUrl);
    await view.click(`${switcher} button[type="submit"]`);
    await view.until(() => view.query('[data-chain-id="125000002"]') !== null);
    expect(fetchChainId).toHaveBeenCalledTimes(2);
    expect(preferencesRepository.read().networks).toEqual([first, second]);
    await view.click('[data-chain-id="125000002"] button');
    expect(preferencesRepository.read().activeChainId).toBe(second.chainId);
    expect(getActiveRpcUrl()).toBe(second.rpcUrl);
    expectNetworkCard(view, second);

    await confirmRemove(view, 'Virtual chain 1');
    expect(preferencesRepository.read().networks).toEqual([second]);
    expect(view.query('[data-chain-id="125000001"]')).toBeNull();
    expect(getActiveRpcUrl()).toBe(second.rpcUrl);
    const savedPreferences = preferencesRepository.read();
    await view.unmount();
    ({ view, pages } = await mountNetworkPage());
    expect(preferencesRepository.read()).toEqual(savedPreferences);
    expect(view.query('[data-chain-id="125000001"]')).toBeNull();
    expect(view.query('[data-chain-id="125000002"] button')?.getAttribute('aria-pressed')).toBe(
      'true'
    );
    expectNetworkCard(view, second);
    expect(getActiveRpcUrl()).toBe(second.rpcUrl);
    expect(fetchChainId).toHaveBeenCalledTimes(2);

    await confirmRemove(view, 'Virtual chain 2');
    expect(preferencesRepository.read().networks).toEqual([]);
    expect(preferencesRepository.read().activeChainId).toBe(rootNetwork().chainId);
    expect(getActiveRpcUrl()).toBe(PAXEER_CONFIG.rpcUrl);
    expectNetworkCard(view, rootNetwork());
    expect(view.query('[data-chain-id="125000002"]')).toBeNull();
    expect(view.query('[data-chain-id="125"] button')?.getAttribute('aria-pressed')).toBe('true');
  } finally {
    await view.unmount();
  }
}

async function settings_network_view_refuses_a_mismatched_endpoint_chain_id() {
  const first = virtualNetwork(125000001, 'Virtual chain 1');
  const fetchChainId = vi.fn(async () => chainIdResponse(125000002));
  vi.stubGlobal('fetch', fetchChainId);
  const { view } = await mountNetworkPage();
  try {
    const before = preferencesRepository.read();
    await view.type('#virtual-chain-id', '1');
    await view.click(`${switcher} button[type="submit"]`);
    await view.until(() => view.query(`${switcher} [role="alert"]`) !== null);
    expect(view.text(`${switcher} [role="alert"]`)).toBe(
      'RPC reports chain 125000002; expected chain 125000001.'
    );
    expect(fetchChainId).toHaveBeenCalledExactlyOnceWith(first.rpcUrl, expect.any(Object));
    expect(preferencesRepository.read()).toEqual(before);
    expect(getActiveRpcUrl()).toBe(PAXEER_CONFIG.rpcUrl);
    expect(view.query('[data-chain-id="125000001"]')).toBeNull();
    expectNetworkCard(view, rootNetwork());
  } finally {
    await view.unmount();
  }
}

async function settings_custom_rpc_page_keeps_save_and_reset_controls() {
  const customRpc = 'https://custom-rpc.example/';
  const fetchChainId = vi.fn(async (url: URL, init: RequestInit) => {
    expect(url.toString()).toBe(customRpc);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      jsonrpc: '2.0',
      id: 'paxport-rpc-check',
      method: 'eth_chainId',
      params: [],
    });
    return chainIdResponse(PAXEER_CONFIG.chainId, 'paxport-rpc-check');
  });
  vi.stubGlobal('fetch', fetchChainId);
  const view = await mount(providers(<RpcPage />));
  try {
    expect(view.text('h2')).toBe(messages.settings.customRpc);
    await view.type(customRpcInput, customRpc);
    await clickButton(view, messages.settings.saveRpc);
    await view.until(() => preferencesRepository.read().customRpc === customRpc);
    expect(view.text('[role="status"]')).toContain(`Connected to chain ${PAXEER_CONFIG.chainId}`);
    expect(getActiveRpcUrl()).toBe(customRpc);
    expect(fetchChainId).toHaveBeenCalledTimes(1);
    await clickButton(view, priorityMessages.defaultRpc);
    expect(preferencesRepository.read().customRpc).toBeNull();
    expect(view.query<HTMLInputElement>(customRpcInput)?.value).toBe('');
    expect(getActiveRpcUrl()).toBe(PAXEER_CONFIG.rpcUrl);
    expect(view.text('[role="status"]')).toBe('Using the default Paxeer RPC');
  } finally {
    await view.unmount();
  }
}

async function settings_root_rows_open_their_pages() {
  const { view, pages } = await mountSettings();
  try {
    expect(view.query(switcher)).toBeNull();
    for (const label of [
      messages.settings.displayPreferences,
      'Appearance',
      messages.settings.notifications,
      messages.settings.networkRpc,
      messages.nav.contacts,
      messages.settings.advanced,
      messages.settings.about,
    ]) {
      await clickButton(view, label);
    }
    expect(pages).toEqual([
      'preferences',
      'appearance',
      'notifications',
      'network',
      'contacts',
      'advanced',
      'about',
    ]);
    expect(view.query('[data-settings-row="security"]')).toBeNull();
    expect(view.text('[data-settings-row="sign-out"]')).toContain(messages.settings.signOut);
  } finally {
    await view.unmount();
  }
  // Once a later part registers the Security page, its row appears and opens it.
  const later = await mountSettings(() => true);
  try {
    await later.view.click('[data-settings-row="security"] button');
    expect(later.pages).toEqual(['security']);
  } finally {
    await later.view.unmount();
  }
}

test('Connected apps and Agent wallets root rows work on both interfaces', async () => {
  const original = document.documentElement.getAttribute('data-interface');
  try {
    for (const iface of ['phone', 'desktop']) {
      document.documentElement.setAttribute('data-interface', iface);
      const openPage = vi.fn();
      const openAgents = vi.fn();
      const view = await mount(
        providers(
          <SettingsWidget
            onOpenPage={openPage}
            onSelectSection={openPage}
            onOpenAgentWallets={openAgents}
          />
        )
      );
      try {
        expect(view.text('[data-settings-row="connected-apps"]')).toBe('Connected apps');
        expect(view.text('[data-settings-row="agent-wallets"]')).toBe('Agent wallets');
        await view.click('[data-settings-row="connected-apps"] button');
        expect(openPage).toHaveBeenCalledExactlyOnceWith('connected-apps');
        await view.click('[data-settings-row="agent-wallets"] button');
        expect(openAgents).toHaveBeenCalledExactlyOnceWith();
      } finally {
        await view.unmount();
      }
    }
  } finally {
    if (original === null) document.documentElement.removeAttribute('data-interface');
    else document.documentElement.setAttribute('data-interface', original);
  }
});

test(
  settings_network_view_adds_switches_removes_and_persists_virtual_networks.name,
  settings_network_view_adds_switches_removes_and_persists_virtual_networks
);
test(
  settings_network_view_refuses_a_mismatched_endpoint_chain_id.name,
  settings_network_view_refuses_a_mismatched_endpoint_chain_id
);
test(
  settings_custom_rpc_page_keeps_save_and_reset_controls.name,
  settings_custom_rpc_page_keeps_save_and_reset_controls
);
test(settings_root_rows_open_their_pages.name, settings_root_rows_open_their_pages);

async function settings_sign_out_asks_before_ending_the_wallet_session() {
  const original = document.documentElement.getAttribute('data-interface');
  try {
    for (const kind of ['phone', 'desktop']) {
      document.documentElement.setAttribute('data-interface', kind);
      const recipient = {
        address: '0x1111111111111111111111111111111111111111',
        timestamp: Date.now(),
      };
      recentRecipientsRepository.write([recipient]);
      const { view } = await mountSettings();
      try {
        const open = () => view.click('[data-settings-row="sign-out"] button');
        await open();
        let dialog = document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]');
        expect(dialog?.textContent).toContain('Sign out of this wallet?');
        expect(recentRecipientsRepository.read()).toEqual([recipient]);
        const cancel = Array.from(dialog!.querySelectorAll<HTMLButtonElement>('button')).find(
          (button) => button.textContent?.trim() === 'Cancel'
        )!;
        if (kind === 'desktop') expect(document.activeElement).toBe(cancel);
        await act(async () => cancel.click());
        expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).toBeNull();
        expect(recentRecipientsRepository.read()).toEqual([recipient]);
        await open();
        dialog = document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]');
        const confirm = Array.from(dialog!.querySelectorAll<HTMLButtonElement>('button')).find(
          (button) => button.textContent?.trim() === 'Sign out'
        )!;
        expect(confirm).toBeDefined();
        expect(confirm.className).toContain('danger');
        await act(async () => confirm.click());
        expect(recentRecipientsRepository.read()).toEqual([]);
        expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).toBeNull();
      } finally {
        await view.unmount();
      }
    }
  } finally {
    if (original === null) document.documentElement.removeAttribute('data-interface');
    else document.documentElement.setAttribute('data-interface', original);
  }
}

async function settings_index_rows_exist_on_their_rendered_pages() {
  preferencesRepository.update((current) => ({ ...current, developerMode: true }));
  for (const entry of SETTINGS_INDEX.filter((entry) => entry.row)) {
    if (entry.slug === 'security') {
      const bytes = structuredClone(new Uint8Array());
      vi.stubGlobal('Uint8Array', bytes.constructor);
      vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
      vi.stubGlobal('crypto', webcrypto);
      const originalUrl = window.location.href;
      window.history.replaceState(null, '', '/wallet/');
      let api: SecurityCaseApi;
      const view = await mount(
        <SecurityCaseTree
          local={{ store: createMemoryStore() }}
          probe={(value) => {
            api = value;
          }}
        />
      );
      try {
        await view.until(() => api.wallet.status === 'signed-out', 'wallet initialized');
        await act(async () => {
          const phrase = await api.wallet.generateLocalPhrase();
          await api.wallet.createLocalWallet(phrase, '593827');
        });
        await view.until(() => api.wallet.status === 'ready', 'wallet ready');
        await act(async () => api.shell.openSheet({ name: 'settings' }, { page: entry.slug }));
        expect(view.all(`[data-settings-row="${entry.row}"]`), entry.id).toHaveLength(1);
      } finally {
        await view.unmount();
        window.history.replaceState(null, '', originalUrl);
      }
      continue;
    }
    const page =
      entry.slug === 'advanced' ? (
        <AdvancedPage />
      ) : entry.slug === 'about' ? (
        <AboutPage environment={null} />
      ) : entry.slug === '' ? (
        <SettingsWidget />
      ) : null;
    expect(page, entry.slug).not.toBeNull();
    const view = await mount(providers(page));
    try {
      expect(view.all(`[data-settings-row="${entry.row}"]`), entry.id).toHaveLength(1);
    } finally {
      await view.unmount();
    }
  }
}

async function settings_advanced_omits_switches_without_consumers() {
  for (const developerMode of [false, true]) {
    preferencesRepository.update((current) => ({ ...current, developerMode, showHexData: true }));
    const view = await mount(providers(<AdvancedPage />));
    try {
      expect(view.container.textContent).toContain(messages.settings.developerMode);
      expect(view.container.textContent?.includes(messages.settings.showHexData)).toBe(developerMode);
      expect(view.all('[role="switch"]')).toHaveLength(developerMode ? 2 : 1);
      expect(
        view.query(`[role="switch"][aria-label="${messages.settings.developerMode}"]`)
          ?.getAttribute('aria-checked')
      ).toBe(String(developerMode));
      expect(view.query('[data-settings-row="fee"]') !== null).toBe(developerMode);
      expect(view.query('[data-settings-row="nonce"]') !== null).toBe(developerMode);
      expect(view.query('[data-settings-row="hex"]') !== null).toBe(developerMode);
      expect(view.container.textContent).not.toContain(settingsWording('en').advancedEmpty);
    } finally {
      await view.unmount();
    }
  }
}

async function settings_push_denied_shows_browser_settings_message() {
  const feedback = pushFailureFeedback('denied', 'en');
  expect(feedback).toEqual({
    blocked: true,
    sub: 'Notifications are blocked in your browser settings',
    toast: null,
  });
  const view = await mount(
    <LocaleProvider>
      <PushNotificationSwitch
        state={{ pushSupported: true, notificationPermission: 'denied', isSubscribed: false }}
      />
    </LocaleProvider>
  );
  try {
    expect(view.container.textContent).toContain(feedback.sub);
    expect(view.query('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    expect(view.query<HTMLButtonElement>('[role="switch"]')?.disabled).toBe(true);
  } finally {
    await view.unmount();
  }
}

async function settings_push_null_subscription_reports_failure() {
  expect(await settlePushSubscription(subscribeToPush())).toBe(false);
  expect(pushFailureFeedback('granted', 'en')).toEqual({
    blocked: false,
    sub: null,
    toast: 'Could not turn on notifications',
  });
}

async function settings_push_registration_error_reports_failure() {
  const error = new PushRegistrationError({
    ok: false,
    code: 'BROWSER_UNAVAILABLE',
    retryable: true,
  });
  expect(await settlePushSubscription(Promise.reject(error))).toBe(false);
  expect(pushFailureFeedback('default', 'en')).toEqual({
    blocked: false,
    sub: null,
    toast: 'Could not turn on notifications',
  });
}

function settings_messages_cover_every_supported_language() {
  for (const locale of SUPPORTED_LOCALES) {
    for (const message of Object.values(settingsWording(locale)))
      expect(message.length).toBeGreaterThan(0);
  }
}

test(
  settings_sign_out_asks_before_ending_the_wallet_session.name,
  settings_sign_out_asks_before_ending_the_wallet_session
);
test(
  settings_index_rows_exist_on_their_rendered_pages.name,
  settings_index_rows_exist_on_their_rendered_pages
);
test(
  settings_advanced_omits_switches_without_consumers.name,
  settings_advanced_omits_switches_without_consumers
);
test(
  settings_push_denied_shows_browser_settings_message.name,
  settings_push_denied_shows_browser_settings_message
);
test(
  settings_push_null_subscription_reports_failure.name,
  settings_push_null_subscription_reports_failure
);
test(
  settings_push_registration_error_reports_failure.name,
  settings_push_registration_error_reports_failure
);
test(
  settings_messages_cover_every_supported_language.name,
  settings_messages_cover_every_supported_language
);
