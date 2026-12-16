// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { currencyRatesRepository } from '@/platform/storage/repositories';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { IdentitySession } from '@/wallet/identity';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { EMAIL, EMAIL_CODE, startGateway, type TestGateway } from '@/wallet/test/gateway';
import { announceInjected, INJECTED_UUID, TestInjectedProvider } from '@/wallet/test/injected';
import { securityWording } from '@/widgets/security/wording';
import { SettingsWidget } from './SettingsWidget';

vi.hoisted(() => {
  vi.stubEnv('NEXT_PUBLIC_PAXEER_RPC_URL', 'https://rpc.example');
  vi.stubEnv('NEXT_PUBLIC_CHAIN_ID', '125');
  vi.stubEnv('NEXT_PUBLIC_EXPLORER_BASE', 'https://explorer.example');
});

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const LOCK_ROW = '[data-settings-row="lock-now"]';
let view: Mounted | undefined;
let current: WalletContextValue;
let gateway: TestGateway | undefined;
const identities: IdentitySession[] = [];
let originalInterface: string | undefined;

function Probe() {
  const wallet = useWallet();
  useLayoutEffect(() => {
    current = wallet;
  });
  return null;
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  localStorage.clear();
  sessionStorage.clear();
  currencyRatesRepository.write({ base: 'USD', rates: { USD: 1 }, fetchedAt: Date.now() });
  originalInterface = document.documentElement.dataset.interface;
});

afterEach(async () => {
  await view?.unmount();
  view = undefined;
  for (const identity of identities.splice(0)) identity.stop();
  await gateway?.close();
  gateway = undefined;
  if (originalInterface === undefined) delete document.documentElement.dataset.interface;
  else document.documentElement.dataset.interface = originalInterface;
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function openSettings(mode: 'local' | 'embedded' | 'injected', deviceLock = false) {
  const target = new EventTarget();
  if (mode === 'injected') announceInjected(target, new TestInjectedProvider());
  if (mode === 'embedded') gateway = await startGateway();
  const notify = vi.fn();
  view = await mount(
    <WalletProvider
      config={gateway?.config ?? null}
      identity={mode === 'embedded' ? undefined : null}
      createIdentity={(config, options) => {
        const identity = IdentitySession.create(config, { ...options, detectSessionInUrl: false });
        identities.push(identity);
        return identity;
      }}
      identityStorage={localStorage}
      eventTarget={target}
      local={{ store: createMemoryStore() }}
    >
      <LocaleProvider>
        <ThemeProvider>
          <Probe />
          <SettingsWidget notify={notify} />
        </ThemeProvider>
      </LocaleProvider>
    </WalletProvider>
  );
  await view.until(() => current.status === 'signed-out', 'wallet initialized');
  await act(async () => {
    if (mode === 'local') await current.restoreLocalWallet(PHRASE, PIN);
    else if (mode === 'embedded') await current.verifyEmailCode(EMAIL, EMAIL_CODE);
    else await current.connectInjected(INJECTED_UUID);
  });
  if (deviceLock) await act(async () => current.setEmbeddedLock(PIN));
  await view.until(() => current.status === 'ready', 'wallet ready');
  expect(current.mode).toBe(mode);
  return notify;
}

describe.each(['phone', 'desktop'] as const)('Settings root lock on %s', (iface) => {
  beforeEach(() => {
    document.documentElement.dataset.interface = iface;
  });

  it.each(['local', 'embedded'] as const)(
    'locks the %s wallet and notifies from above Sign out',
    async (mode) => {
      const notify = await openSettings(mode, mode === 'embedded');
      const row = view!.query(LOCK_ROW);
      expect(row?.textContent).toBe(securityWording('en').lockNow);
      const group = row?.closest('section');
      const signOut = view!.query('[data-settings-row="sign-out"]');
      expect(group?.contains(signOut)).toBe(false);
      expect(group?.nextElementSibling?.contains(signOut)).toBe(true);
      expect(row?.querySelector('svg.lucide-lock')).not.toBeNull();
      expect(notify).not.toHaveBeenCalled();
      await view!.click(`${LOCK_ROW} button`);
      await view!.until(() => current.status === 'locked', 'wallet locked');
      expect(current.wallet).toBeNull();
      expect(notify).toHaveBeenCalledExactlyOnceWith(securityWording('en').toastLocked);
    }
  );

  it('omits Lock now for an embedded wallet without a device lock', async () => {
    const notify = await openSettings('embedded');
    expect(current.embeddedLock).toBeNull();
    expect(view!.query(LOCK_ROW)).toBeNull();
    expect(view!.container.textContent).not.toContain(securityWording('en').lockNow);
    expect(notify).not.toHaveBeenCalled();
  });

  it('omits Lock now for a browser wallet', async () => {
    const notify = await openSettings('injected');
    expect(view!.query(LOCK_ROW)).toBeNull();
    expect(view!.container.textContent).not.toContain(securityWording('en').lockNow);
    expect(notify).not.toHaveBeenCalled();
  });
});
