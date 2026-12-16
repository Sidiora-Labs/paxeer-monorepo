// @vitest-environment jsdom
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { parseShellUrl, serializeRoute, type ShellRoute } from '@/domains/shell';
import {
  AGENT_WALLETS_MESSAGES,
  BROWSER_MESSAGES,
  CONNECTED_APPS_MESSAGES,
  DAPP_APPROVAL_MESSAGES,
  NATIVE_MESSAGES,
  SUPPORTED_LOCALES,
} from '@/lib/locale';
import { currencyRatesRepository, preferencesRepository } from '@/platform/storage/repositories';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { PWAProvider } from '@/providers/PWAProvider';
import { ThemeProvider } from '@/theme/ThemeProvider';
import type { Interface } from '@/theme/interface';
import { WalletProvider } from '@/wallet/WalletProvider';
import { searchSettings } from '@/widgets/settings/settingsIndex';
import { desktopPresentation, registryConfig, shellRouteDefinition } from './registerShellRoute';
import { FrameContent } from './ShellFrame';
import { ShellProvider } from './ShellProvider';
import { topRoute } from './navigator';
import { useShell } from './useShell';
import { routeTitle, useDesktopCopy } from './desktop/copy';
import './routeRegistry';

vi.hoisted(() => {
  vi.stubEnv('NEXT_PUBLIC_PAXEER_RPC_URL', 'https://rpc.example');
  vi.stubEnv('NEXT_PUBLIC_CHAIN_ID', '125');
  vi.stubEnv('NEXT_PUBLIC_EXPLORER_BASE', 'https://explorer.example');
});

let view: Mounted | undefined;

beforeEach(() => {
  vi.stubGlobal('matchMedia', (media: string): MediaQueryList => {
    const target = new EventTarget();
    return {
      media,
      matches: false,
      onchange: null,
      addListener: (listener) => target.addEventListener('change', listener as EventListener),
      removeListener: (listener) => target.removeEventListener('change', listener as EventListener),
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      dispatchEvent: target.dispatchEvent.bind(target),
    };
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(async () => {
  await view?.unmount();
  view = undefined;
  localStorage.clear();
  document.documentElement.removeAttribute('data-interface');
  window.history.replaceState(null, '', '/wallet/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(() => vi.unstubAllEnvs());

function CurrentRoute() {
  const shell = useShell();
  const route = topRoute(shell.location);
  const copy = useDesktopCopy();
  return (
    <>
      <output data-route={route.name}>{routeTitle(route, copy)}</output>
      <FrameContent route={route} presentation={shell.interface === 'phone' ? 'phone' : 'bare'} />
    </>
  );
}

async function open(route: ShellRoute, iface: Interface) {
  document.documentElement.setAttribute('data-interface', iface);
  window.history.replaceState(null, '', serializeRoute(route));
  currencyRatesRepository.write({ base: 'USD', rates: { USD: 1 }, fetchedAt: Date.now() });
  view = await mount(
    <WalletProvider config={null} identity={null}>
      <LocaleProvider>
        <ThemeProvider>
          <PWAProvider>
            <ShellProvider config={registryConfig} interface={iface}>
              <CurrentRoute />
            </ShellProvider>
          </PWAProvider>
        </ThemeProvider>
      </LocaleProvider>
    </WalletProvider>
  );
  return view;
}

for (const iface of ['phone', 'desktop'] as const) {
  for (const [name, catalogue] of [
    ['browser', BROWSER_MESSAGES],
    ['agent-wallets', AGENT_WALLETS_MESSAGES],
  ] as const) {
    it(`resolves and renders ${name} on ${iface}`, async () => {
      const route = { name };
      expect(parseShellUrl(serializeRoute(route))).toEqual({
        ok: true,
        value: { route, replace: false },
      });
      expect(shellRouteDefinition(name)?.kind).toBe('pushed');
      expect(desktopPresentation(route)).toEqual({
        layout: 'wide',
        form: 'page',
        width: undefined,
      });
      const rendered = await open(route, iface);
      expect(rendered.text('[data-route]')).toBe(catalogue.en.title);
      expect(rendered.text('section h1')).toBe(catalogue.en.title);
      expect(rendered.container.textContent).toContain(catalogue.en.unavailable);
      expect(rendered.query('[data-shell-content="bare"]') !== null).toBe(iface === 'desktop');
    });
  }

  it(`opens Connected apps and Agent wallets from Settings on ${iface}`, async () => {
    const rendered = await open({ name: 'settings' }, iface);
    expect(rendered.text('[data-settings-row="connected-apps"]')).toBe(
      CONNECTED_APPS_MESSAGES.en.title
    );
    expect(rendered.text('[data-settings-row="agent-wallets"]')).toBe(
      AGENT_WALLETS_MESSAGES.en.title
    );
    await rendered.click('[data-settings-row="connected-apps"] button');
    expect(window.location.search).toContain('page=connected-apps');
    expect(rendered.query('[data-settings-page="Connected apps"]')).not.toBeNull();
    await rendered.unmount();
    view = undefined;
    const root = await open({ name: 'settings' }, iface);
    await root.click('[data-settings-row="agent-wallets"] button');
    expect(root.query('[data-route="agent-wallets"]')).not.toBeNull();
    expect(window.location.search).toBe('?screen=agent-wallets');
    expect(root.query('[data-settings-root]')).toBeNull();
  });
}

it('registers every catalogue in all ten languages and keeps the feature wording', () => {
  for (const catalogue of [
    DAPP_APPROVAL_MESSAGES,
    CONNECTED_APPS_MESSAGES,
    BROWSER_MESSAGES,
    AGENT_WALLETS_MESSAGES,
    NATIVE_MESSAGES,
  ]) {
    expect(Object.keys(catalogue).sort()).toEqual([...SUPPORTED_LOCALES].sort());
    for (const locale of SUPPORTED_LOCALES) expect(catalogue[locale].title.trim()).not.toBe('');
  }
  for (const locale of SUPPORTED_LOCALES) {
    expect(DAPP_APPROVAL_MESSAGES[locale].request.trim()).not.toBe('');
    expect(DAPP_APPROVAL_MESSAGES[locale].simulation.trim()).not.toBe('');
    expect(NATIVE_MESSAGES[locale].reason.trim()).not.toBe('');
    expect(NATIVE_MESSAGES[locale].unavailable.trim()).not.toBe('');
  }
});

it('gives desktop routes their translated catalogue titles', async () => {
  preferencesRepository.update((current) => ({ ...current, language: 'ja' }));
  const rendered = await open({ name: 'browser' }, 'desktop');
  expect(rendered.text('[data-route]')).toBe(BROWSER_MESSAGES.ja.title);
});

it('searches Connected apps as a page and Agent wallets as a root row', () => {
  const options = {
    mode: 'local' as const,
    hasPage: (slug: string) => registryConfig.hasPage('settings', slug),
  };
  expect(searchSettings('Connected apps', options)).toMatchObject([
    { id: 'connected-apps', slug: 'connected-apps' },
  ]);
  expect(searchSettings('Agent wallets', options)).toMatchObject([
    { id: 'agent-wallets', slug: '', row: 'agent-wallets' },
  ]);
});
