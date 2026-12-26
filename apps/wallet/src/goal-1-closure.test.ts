// @vitest-environment jsdom
import { act, createElement, useContext, type ReactNode } from 'react';
import { NextRequest } from 'next/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { parseShellUrl, type ShellRoute } from '@/domains/shell';
import { parseProtocolUrl } from '@/domains/shell/protocol';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { preferencesRepository } from '@/platform/storage/repositories';
import { KonstaRoot } from '@/theme/KonstaRoot';
import { LEGACY_IMPORT_MESSAGES } from '@/lib/locale/security-messages';
import { CONNECTED_APPS_MESSAGES } from '@/lib/locale/connected-apps-messages';
import { appLinkRoute } from '@/lib/native';
import { pnsConfigured } from '@/lib/pns';
import { buildManifest } from '@/pwa/manifest';
import { notificationAllowed, parseNotificationPreferences } from '@/pwa/notification-preferences';
import { SelfCustodyOptions } from '@/components/onboarding/SelfCustodyOptions';
import { Onboarding } from '@/components/onboarding/Onboarding';
import { ONBOARDING_STEPS } from '@/components/onboarding/use-onboarding-step';
import { DISCOVER_APPS, matchApps } from '@/widgets/discover/discoverApps';
import { LockScreen } from '@/widgets/lock/LockScreen';
import { useWalletActions } from '@/widgets/portfolio/PortfolioWidget';
import { ActionBand } from '@/widgets/portfolio/ActionBand';
import { IDLE_CHOICES } from '@/widgets/security/AutoLockPage';
import { NativeSessionHost } from '@/widgets/security/shell-route';
import { searchSettings } from '@/widgets/settings/settingsIndex';
import { fromRoute, initialLocation, navigate, topRoute } from '@/widgets/shell/navigator';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import {
  getShellRoute,
  registryConfig,
  shellHosts,
  shellPageComponent,
} from '@/widgets/shell/registerShellRoute';
import { currentStep, startMachine } from '@/widgets/walletSetup/machine';
import { GET as runPushJobs } from '@/app/api/push/cron/route';
import { DappApprovalDialog } from '@/wallet/connect/ConnectProposal';
import { ApprovedWalletProvider } from '@/wallet/approval/ApprovalHost';
import { ConnectApprovalContext, ConnectRuntimeContext } from '@/wallet/connect/useConnect';
import type { ConnectApprovalPort } from '@/wallet/connect/runtime';
import { BridgeView } from '@/surfaces/BridgeView';
import '@/widgets/shell/routeRegistry';

const fixtures = vi.hoisted(() => {
  const account = {
    id: 'local:closure',
    mode: 'local',
    name: 'Savings',
    address: '0x1111111111111111111111111111111111111111',
    secretId: 'closure',
    kind: 'single-key',
    hidden: false,
    lastOfSecret: true,
    path: null,
  };
  return {
    account,
    wallet: {
      accounts: [account],
      activeAccount: account,
      address: account.address,
      mode: 'local',
      status: 'ready',
      ready: true,
      busy: false,
      chainId: 125,
      identity: null,
      embeddedLock: null,
      hasLocalWallet: true,
      localAvailable: true,
      injected: [],
      writeEpoch: 0,
      wallet: {
        provider: {
          request: vi.fn(async () => {
            throw new Error('Unexpected chain request');
          }),
        },
      },
      localIdleMinutes: 15,
      localState: { locked: true, hasPasskey: false, waitSeconds: 0 },
      pinFormat: () => 'six',
      refreshLocalState: async () => {},
      setLocalIdleMinutes: vi.fn(),
      signMessage: vi.fn(),
    },
    openPage: vi.fn(),
    setHeader: vi.fn(),
    watchTransfers: vi.fn(async () => ({
      wallets: 1,
      sent: 1,
      failed: 0,
      explorerFailures: 0,
      busy: false,
    })),
    frame: { route: { name: 'accounts', page: 'account' }, isTop: true },
    query: {
      data: undefined,
      isPending: false,
      isError: false,
      isFetching: false,
      refetch: vi.fn(),
    },
  };
});

let locale: Locale = 'en';
vi.mock('@/wallet/WalletProvider', async (original) => ({
  ...(await original<object>()),
  useWallet: () => fixtures.wallet,
  useWalletState: () => fixtures.wallet,
}));
vi.mock('@/providers/WalletProvider', async (original) => ({
  ...(await original<object>()),
  useWallet: () => fixtures.wallet,
  useWalletState: () => fixtures.wallet,
}));
vi.mock('@/widgets/shell/useShell', async (original) => ({
  ...(await original<object>()),
  useShellHeader: fixtures.setHeader,
  useFrameInfo: () => fixtures.frame,
  useShell: () => ({
    pop: vi.fn(),
    toast: vi.fn(),
    openExplorer: vi.fn(),
    setDirty: vi.fn(),
    openPage: fixtures.openPage,
    pushSheetPage: vi.fn(),
    openSheet: vi.fn(),
  }),
}));
vi.mock('@/theme/interface', async (original) => ({
  ...(await original<object>()),
  useInterface: () => 'phone',
}));
vi.mock('@/widgets/lock/proof', async (original) => ({
  ...(await original<object>()),
  useProof: () => vi.fn(),
}));
vi.mock('@/wallet/legacy-wallet', async (original) => ({
  ...(await original<object>()),
  useLegacyWalletRecords: () => [{ kind: 'vault', namespace: 'wallet', value: {} }],
}));
vi.mock('@/providers/PWAProvider', () => ({
  usePWA: () => ({
    pushSupported: true,
    notificationPermission: 'granted',
    isSubscribed: true,
    subscribePush: vi.fn(),
    unsubscribePush: vi.fn(),
  }),
}));
vi.mock('@/widgets/send/useSendableTokens', async (original) => ({
  ...(await original<object>()),
  useSendableTokens: () => ({ tokens: [], loading: false }),
}));
vi.mock('@/lib/queries', async (original) => ({
  ...(await original<object>()),
  usePortfolioQuery: () => fixtures.query,
  usePaxPriceQuery: () => fixtures.query,
}));
vi.mock('@/lib/queries/portfolioValue', async (original) => ({
  ...(await original<object>()),
  usePaxDayPriceQuery: () => fixtures.query,
  usePortfolioValueQuery: () => fixtures.query,
}));
vi.mock('@/widgets/tokenDetail/detailQueries', async (original) => ({
  ...(await original<object>()),
  useTokenDetailHistoryQuery: () => fixtures.query,
}));
vi.mock('@/server/transfer-watch', () => ({ watchTransfers: fixtures.watchTransfers }));
vi.mock('@/server/push-service', () => ({
  processPendingCampaigns: async () => ({ processed: 0, results: [] }),
  sendInactivityNudges: async () => ({ total: 0, sent: 0, failed: 0, removed: 0 }),
}));

let view: Mounted | undefined;
let client: QueryClient;
let unexpectedReads: string[];

beforeEach(() => {
  locale = 'en';
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/wallet/');
  fixtures.wallet.status = 'ready';
  vi.clearAllMocks();
  unexpectedReads = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const key of [
    'NEXT_PUBLIC_PNS_CONTROLLER',
    'NEXT_PUBLIC_PNS_PUBLIC_RESOLVER',
    'NEXT_PUBLIC_PNS_REVERSE_REGISTRAR',
  ])
    vi.stubEnv(key, '');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url === `/wallet/api/points/balance/${fixtures.account.address}/`)
        return Response.json({ found: true, balance: { available: 42, pending: 0 } });
      if (url.includes(`/addresses/${fixtures.account.address}/nft`))
        return Response.json({ items: [], next_page_params: null });
      unexpectedReads.push(url);
      throw new Error('Unexpected wallet read');
    })
  );
});

afterEach(async () => {
  await view?.unmount();
  view = undefined;
  client.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  expect(unexpectedReads).toEqual([]);
});

async function render(node: ReactNode) {
  preferencesRepository.update((preferences) => ({ ...preferences, language: locale }));
  view = await mount(
    createElement(
      KonstaRoot,
      null,
      createElement(
        LocaleProvider,
        null,
        createElement(
          QueryClientProvider,
          { client },
          createElement(ShellProvider, {
            config: registryConfig,
            interface: 'phone',
            children: node,
          })
        )
      )
    )
  );
  return view;
}

function reachable(screen: string, page?: string) {
  const query = new URLSearchParams({ screen, ...(page ? { page } : {}) });
  const parsed = parseShellUrl(`/wallet/?${query}`);
  expect(parsed.ok, `${screen}/${page ?? ''} must parse`).toBe(true);
  if (!parsed.ok) throw new Error(`Wallet route ${screen} is unavailable`);
  const route = parsed.value.route;
  expect(route).toEqual({ name: screen, ...(page ? { page } : {}) });
  expect(topRoute(fromRoute(route, registryConfig).location)).toEqual(route);
  for (const iface of ['phone', 'desktop'] as const)
    expect(topRoute(navigate(initialLocation(), route, registryConfig, iface))).toEqual(route);
  const component = page
    ? shellPageComponent(route.name, page)
    : getShellRoute(route.name)?.component;
  expect(component, `${screen}/${page ?? ''} must have a view`).toBeDefined();
  if (!component) throw new Error('Wallet view is unavailable');
  return createElement(component, { route });
}

describe('Goal 1 feature entry points', () => {
  test('legacy import is offered from own-key setup', async () => {
    reachable('accounts', 'add');
    const setup = vi.fn();
    await render(
      createElement(SelfCustodyOptions, {
        injected: [],
        busy: false,
        error: null,
        localAvailable: true,
        onBack: vi.fn(),
        onConnectInjected: vi.fn(),
        onSetup: setup,
      })
    );
    const offer = view!
      .all<HTMLButtonElement>('button')
      .find((button) => button.textContent?.includes(LEGACY_IMPORT_MESSAGES.en.offer));
    expect(offer).toBeDefined();
    offer!.setAttribute('data-legacy-offer', '');
    await view!.click('[data-legacy-offer]');
    expect(setup).toHaveBeenCalledExactlyOnceWith('legacy');
    expect(ONBOARDING_STEPS).toContain('legacy-import');
    expect(currentStep(startMachine('legacy', { passkey: false }))).toBe('entry');
  });

  test('kept-session idle choices are reachable from Security', async () => {
    await render(reachable('settings', 'security/auto-lock'));
    expect(view!.query('[role="radiogroup"]')).not.toBeNull();
    expect(IDLE_CHOICES).toEqual([5, 15, 30, 60]);
  });

  test('own-key onboarding opens the legacy import form', async () => {
    window.history.replaceState(null, '', '/wallet/?onboarding=self-custody');
    await render(createElement(Onboarding));
    const offer = view!
      .all<HTMLButtonElement>('button')
      .find((button) => button.textContent?.includes(LEGACY_IMPORT_MESSAGES.en.offer));
    expect(offer).toBeDefined();
    await act(async () => offer!.click());
    expect(window.history.state.onboarding).toBe('legacy-import');
    expect(view!.container.textContent).toContain(LEGACY_IMPORT_MESSAGES.en.oldPin);
    expect(view!.query('input[type="password"]')).not.toBeNull();
    expect(view!.container.textContent).toContain(LEGACY_IMPORT_MESSAGES.en.open);
  });

  test.each(['PAX Colosseum', 'KindleLaunch'])(
    'Discover omits the retired %s system-browser link',
    (title) => {
      reachable('discover');
      expect(DISCOVER_APPS.some((item) => item.title === title)).toBe(false);
      expect(matchApps(title)).toEqual([]);
    }
  );

  test.each(['Sidiora DEX'])(
    'Discover exposes %s as a system-browser link',
    (title) => {
      reachable('discover');
      const app = DISCOVER_APPS.find((item) => item.title === title);
      expect(app).toBeDefined();
      expect(app?.target).toMatchObject({ kind: 'external' });
      expect(app?.leaves).toBe(true);
      expect(matchApps(title)).toContainEqual(app);
      if (app?.target.kind === 'external') expect(new URL(app.target.url).protocol).toBe('https:');
    }
  );

  test('Names opens its unconfigured state without making a chain request', async () => {
    expect(pnsConfigured()).toBe(false);
    await render(reachable('pns'));
    expect(view!.container.textContent).toContain('Names are not available');
    expect(fetch).not.toHaveBeenCalled();
  });

  test('the installed protocol handler resolves to the registered Receive route', () => {
    const handler = buildManifest().protocol_handlers.find(
      (entry) => entry.protocol === 'web+paxeer'
    );
    expect(handler).toBeDefined();
    const parsed = parseProtocolUrl(
      handler!.url.replace('%s', encodeURIComponent('web+paxeer:?screen=receive'))
    );
    expect(parsed).toEqual({ ok: true, value: { name: 'receive' } });
    reachable('receive');
    expect(
      parseProtocolUrl(
        handler!.url.replace('%s', encodeURIComponent('web+paxeer:?screen=send&to=bad'))
      )?.ok
    ).toBe(false);
  });

  test('the lock view responds to the selected interface language', async () => {
    const labels = new Set<string>();
    for (const language of SUPPORTED_LOCALES) {
      locale = language;
      await render(createElement(LockScreen, { custody: 'local', onAttempt: vi.fn() }));
      const text = view!.container.textContent?.trim() ?? '';
      expect(text.length).toBeGreaterThan(0);
      labels.add(text);
      await view!.unmount();
      view = undefined;
    }
    expect(labels.size).toBe(SUPPORTED_LOCALES.length);
  });

  test('the home Bridge action opens the Bridge surface', async () => {
    reachable('portfolio');
    function Actions() {
      const actions = useWalletActions(vi.fn(), false, fixtures.openPage);
      return createElement(ActionBand, { actions, label: 'Wallet actions', mark: 'home-action' });
    }
    await render(createElement(Actions));
    await view!.click('[data-role="home-action-bridge"]');
    expect(fixtures.openPage).toHaveBeenCalledExactlyOnceWith('/wallet/surfaces/bridge/');
    await view!.unmount();
    await render(createElement(BridgeView, { sidRate: null }));
    expect(view!.query('[data-role="bridge-unavailable"]')?.textContent).toBe(
      'Bridging is currently unavailable.'
    );
    expect(view!.query('[data-surface-form], input, select, [data-action="send"]')).toBeNull();
  });

  test('Notifications exposes price alerts for a subscribed account', async () => {
    await render(reachable('settings', 'notifications'));
    expect(view!.container.textContent).toContain('Price alerts');
    expect(view!.all('button').some((button) => button.textContent === 'Load alerts')).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('received-transfer notifications are reachable through the authenticated push cron route', async () => {
    reachable('settings', 'notifications');
    expect(notificationAllowed('tx_received', parseNotificationPreferences({}))).toBe(true);
    expect(
      notificationAllowed('tx_received', parseNotificationPreferences({ tx_received: false }))
    ).toBe(false);
    vi.stubEnv('PUSH_ADMIN_KEY', 'local-closure-cron-test-key-00000000');
    const refused = await runPushJobs(new NextRequest('http://localhost/wallet/api/push/cron/'));
    expect(refused.status).toBe(401);
    expect(fixtures.watchTransfers).not.toHaveBeenCalled();
    const response = await runPushJobs(
      new NextRequest('http://localhost/wallet/api/push/cron/', {
        headers: { 'x-push-admin-key': 'local-closure-cron-test-key-00000000' },
      })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, transfers: { sent: 1, failed: 0 } });
    expect(fixtures.watchTransfers).toHaveBeenCalledTimes(1);
  });

  test('the registered account page shows an answered points balance', async () => {
    await render(reachable('accounts', 'account'));
    await view!.until(() => view!.container.textContent?.includes('Points') === true, 'Points row');
    const title = view!.all('[data-read-row-title]').find((node) => node.textContent === 'Points');
    expect(
      title?.closest('[data-ui="list-row"]')?.querySelector('[data-read-row-value]')?.textContent
    ).toBe('42');
  });

  test('the registered home route includes read-only collectibles', async () => {
    await render(reachable('portfolio'));
    expect(view!.query('section[aria-label="Collectibles"]')).not.toBeNull();
    expect(view!.query('section[aria-label="Collectibles"] input')).toBeNull();
  });

  test('dApp request approval shows the origin and can be refused before signing', async () => {
    const answer = vi.fn();
    await render(
      createElement(DappApprovalDialog, {
        answer,
        prompt: {
          kind: 'request',
          account: fixtures.account,
          request: {
            id: 'closure-request',
            method: 'personal_sign',
            params: ['Review this message', fixtures.account.address],
            chain_id: 125,
            expires_at: new Date(Date.now() + 300_000).toISOString(),
            origin: 'https://dapp.example',
            origin_status: 'unverified',
            risk: [],
          },
        },
      })
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('https://dapp.example');
    expect(answer).not.toHaveBeenCalled();
    const reject = dialog?.querySelector<HTMLButtonElement>('[data-dapp-reject]');
    expect(reject).not.toBeNull();
    await act(async () => reject!.click());
    expect(answer).toHaveBeenCalledExactlyOnceWith(false);
    expect(fixtures.wallet.signMessage).not.toHaveBeenCalled();
  });

  test('Connected apps opens from its Settings route', async () => {
    await render(reachable('settings', 'connected-apps'));
    const words = CONNECTED_APPS_MESSAGES.en;
    expect(fixtures.setHeader).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'sheet-pushed', title: words.title }),
      [words.title]
    );
    expect(view!.query(`[data-settings-page="${words.title}"]`)).not.toBeNull();
    expect(view!.text('[role="status"]')).toBe(words.unavailable);
    expect(
      searchSettings('Connected apps', {
        mode: 'local',
        hasPage: (slug) => registryConfig.hasPage('settings', slug),
      })
    ).toEqual(expect.arrayContaining([expect.objectContaining({ slug: 'connected-apps' })]));
  });

  test('the wallet provider connects the Settings page to the approval host', async () => {
    vi.stubEnv('NEXT_PUBLIC_PAXEER_CONNECT_API', 'https://link.example');
    fixtures.wallet.status = 'locked';
    let approval: ConnectApprovalPort | null = null;
    function ConnectionPage() {
      approval = useContext(ConnectApprovalContext);
      const runtime = useContext(ConnectRuntimeContext);
      expect(runtime).not.toBeNull();
      return reachable('settings', 'connected-apps');
    }
    await render(
      createElement(ApprovedWalletProvider, {
        config: null,
        identity: null,
        children: createElement(ConnectionPage),
      })
    );
    expect(view!.query('[data-settings-page="Connected apps"]')).not.toBeNull();
    expect(approval).not.toBeNull();
    let answer: ReturnType<ConnectApprovalPort['ask']> | undefined;
    await act(async () => {
      answer = approval!.ask(
        {
          kind: 'request',
          account: fixtures.account,
          request: {
            id: 'closure-host-request',
            method: 'personal_sign',
            params: ['Review this message', fixtures.account.address],
            chain_id: 125,
            expires_at: new Date(Date.now() + 300_000).toISOString(),
            origin: 'https://dapp.example',
            origin_status: 'unverified',
            risk: [],
          },
        },
        new AbortController().signal
      );
    });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('https://dapp.example');
    const reject = dialog?.querySelector<HTMLButtonElement>('[data-dapp-reject]');
    expect(reject).not.toBeNull();
    await act(async () => reject!.click());
    await expect(answer).resolves.toBe(false);
    expect(document.querySelector('[data-dapp-reject]')).toBeNull();
    expect(fixtures.wallet.signMessage).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  test('Browser is registered on both interfaces', () => {
    reachable('browser');
  });

  test('Agent wallets is registered on both interfaces', () => {
    reachable('agent-wallets');
  });

  test('the native bridge is mounted for the session and opens wallet App Links', () => {
    expect(shellHosts()).toContainEqual(['native-session', NativeSessionHost]);
    reachable('settings', 'security');
    const route: ShellRoute = { name: 'receive' };
    expect(appLinkRoute('https://paxportwallet.com/wallet/?screen=receive')).toEqual(route);
    expect(appLinkRoute('https://elsewhere.invalid/wallet/?screen=receive')).toBeNull();
    reachable(route.name);
  });
});
