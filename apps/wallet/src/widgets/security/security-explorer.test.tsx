// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { LocaleProvider } from '@/providers/LocaleProvider';
import type { WalletContextValue } from '@/wallet/WalletProvider';

const h = vi.hoisted(() => ({
  deps: null as unknown as {
    wallet: Pick<
      WalletContextValue,
      | 'mode'
      | 'activeAccount'
      | 'address'
      | 'hasLocalWallet'
      | 'localState'
      | 'localIdleMinutes'
      | 'embeddedLock'
      | 'identity'
    >;
    shell: { interface: string; openExplorer: ReturnType<typeof vi.fn> };
    proof: ReturnType<typeof vi.fn>;
  },
}));

vi.mock('./deps', () => ({
  useSecurityDeps: () => h.deps,
  useSecurityHeader: () => undefined,
}));

import { SecurityPage } from './SecurityPage';

const ACTIVE = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const FALLBACK = '0x0000000000000000000000000000000000000001';
let view: Mounted | null = null;

async function renderSecurity(
  mode: 'local' | 'embedded',
  activeAddress: string | null,
  address: WalletContextValue['address']
) {
  h.deps = {
    wallet: {
      mode,
      activeAccount:
        activeAddress === null
          ? null
          : {
              id: `${mode}:account`,
              address: activeAddress,
              mode,
              name: 'Account 1',
              kind: mode === 'local' ? 'phrase' : 'embedded',
              secretId: mode === 'local' ? 'phrase' : null,
              path: mode === 'local' ? "m/44'/60'/0'/0/0" : null,
              hidden: false,
              lastOfSecret: true,
            },
      address,
      hasLocalWallet: mode === 'local',
      localState: {
        hasWallet: mode === 'local',
        accounts: [],
        activeId: null,
        address: null,
        kind: 'phrase',
        locked: false,
        hasPasskey: false,
        waitSeconds: 0,
      },
      localIdleMinutes: 15,
      embeddedLock: null,
      identity: null,
    },
    shell: { interface: 'phone', openExplorer: vi.fn() },
    proof: vi.fn(),
  };
  view = await mount(
    <LocaleProvider>
      <SecurityPage />
    </LocaleProvider>
  );
  return view;
}

afterEach(async () => {
  await view?.unmount();
  view = null;
});

describe.each(['local', 'embedded'] as const)('%s security explorer', (mode) => {
  test.each([
    { active: ACTIVE, fallback: FALLBACK, expected: ACTIVE },
    { active: ACTIVE, fallback: null, expected: ACTIVE },
    { active: null, fallback: FALLBACK, expected: FALLBACK },
    { active: '', fallback: FALLBACK, expected: FALLBACK },
  ] as const)('opens the address for $active with fallback $fallback', async (addresses) => {
    const page = await renderSecurity(mode, addresses.active, addresses.fallback);
    expect(page.all('[data-settings-row="explorer"]')).toHaveLength(1);
    expect(page.text('[data-settings-row="explorer"]')).toBe('View on explorer');
    expect(h.deps.shell.openExplorer).not.toHaveBeenCalled();
    await page.click('[data-settings-row="explorer"] button');
    expect(h.deps.shell.openExplorer).toHaveBeenCalledExactlyOnceWith(
      `/address/${addresses.expected}`
    );
    expect(h.deps.proof).not.toHaveBeenCalled();
  });

  test('hides the explorer row without an address', async () => {
    const page = await renderSecurity(mode, null, null);
    expect(page.query('[data-settings-row="explorer"]')).toBeNull();
    expect(page.container.textContent).not.toContain('View on explorer');
    expect(h.deps.shell.openExplorer).not.toHaveBeenCalled();
  });
});
