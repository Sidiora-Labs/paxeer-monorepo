// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VaultError } from '@/lib/wallet/v2/vault';
import { readPinFormat } from '@/platform/storage/pin-format';
import { collectPaletteItems } from '@/widgets/shell/desktop/palette/registry';
import { LockGate } from './LockGate';
import { cleanup, flush, key, render, rerender } from './test-kit';

type Status = 'loading' | 'signed-out' | 'connecting' | 'ready' | 'locked';

const wallet = {
  status: 'ready' as Status,
  mode: 'local' as 'local' | 'embedded',
  embeddedLock: null as null | { address: string; keys: string[] },
  pinFormat: readPinFormat,
  localState: {
    hasWallet: true,
    address: undefined,
    kind: 'phrase',
    hasPasskey: false,
    locked: false,
    waitSeconds: 0,
  },
  refreshLocalState: vi.fn(async () => undefined),
  unlockLocalPin: vi.fn(async (_pin: string) => undefined),
  unlockLocalPasskey: vi.fn(async () => undefined),
  unlockEmbeddedPin: vi.fn(async (_pin: string) => undefined),
  unlockEmbeddedPasskey: vi.fn(async () => undefined),
  lockLocal: vi.fn(),
  lockEmbedded: vi.fn(),
  forgetEmbeddedSession: vi.fn(async () => undefined),
};

vi.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => wallet,
  useWalletState: () => ({
    ready: true,
    hasWallet: true,
    accounts: [],
    activeAccount: { name: 'Main' },
  }),
}));

beforeEach(() => {
  wallet.status = 'ready';
  wallet.mode = 'local';
  wallet.embeddedLock = null;
  wallet.localState = { ...wallet.localState, waitSeconds: 0 };
  wallet.unlockLocalPin.mockReset();
});
afterEach(cleanup);

const field = () => document.querySelector<HTMLElement>('[data-part=pin-field]')!;
const view = () => (
  <LockGate>
    <p data-part="account">balance</p>
  </LockGate>
);

describe('LockGate', () => {
  it('renders its children while unlocked', async () => {
    await render(view());
    expect(document.querySelector('[data-part=account]')).not.toBeNull();
    expect(document.querySelector('[data-view=lock]')).toBeNull();
  });

  it('hides the account behind the lock: inert, hidden and not painted', async () => {
    await render(view());
    wallet.status = 'locked';
    await rerender(view());
    expect(document.querySelector('[data-view=lock]')).not.toBeNull();
    const behind = document.querySelector('[data-part=lock-behind]')!;
    expect(behind.contains(document.querySelector('[data-part=account]'))).toBe(true);
    expect(behind.hasAttribute('inert')).toBe(true);
    expect(behind.getAttribute('aria-hidden')).toBe('true');
    expect(behind.className).toContain('invisible');
  });

  it('shows only the lock on a cold start', async () => {
    wallet.status = 'locked';
    await render(view());
    expect(document.querySelector('[data-part=account]')).toBeNull();
  });

  it('shows the wrong-PIN line from the provider’s answer', async () => {
    wallet.status = 'locked';
    wallet.unlockLocalPin.mockRejectedValue(new VaultError('PIN_REFUSED'));
    await render(view());
    for (const digit of '593828') await key(field(), digit);
    await key(field(), 'Enter');
    await flush();
    expect(wallet.unlockLocalPin).toHaveBeenCalledWith('593828');
    expect(document.querySelector('[data-part=pin-line]')?.textContent).toBe(
      'Wrong PIN. Try again.'
    );
  });

  it('shows the provider’s wait and closes the input while it runs', async () => {
    wallet.status = 'locked';
    wallet.localState = { ...wallet.localState, waitSeconds: 30 };
    await render(view());
    expect(document.querySelector('[data-part=pin-line]')?.textContent).toMatch(
      /^Too many attempts/
    );
    await key(field(), '5');
    await key(field(), 'Enter');
    expect(wallet.unlockLocalPin).not.toHaveBeenCalled();
  });

  it('offers "Lock wallet" in the palette while an embedded session has a device lock', async () => {
    wallet.mode = 'embedded';
    wallet.embeddedLock = { address: '0x1', keys: [] };
    await render(view());
    expect(collectPaletteItems().some((item) => item.id === 'lock.lock-wallet')).toBe(true);
    await cleanup();
    expect(collectPaletteItems().some((item) => item.id === 'lock.lock-wallet')).toBe(false);
  });

  it('does not lock an embedded session without a device lock', async () => {
    wallet.status = 'locked';
    wallet.mode = 'embedded';
    await render(view());
    expect(document.querySelector('[data-view=lock]')).toBeNull();
  });
});
