// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://localhost/"}
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { notifyWalletConnected, useWalletToasts } from './use-wallet-toasts';

const account = { status: 'disconnected', address: '' };
vi.mock('wagmi', () => ({ useAccount: () => account }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn() }) }));

const first = '0x1111111111111111111111111111111111111111';
const second = '0x2222222222222222222222222222222222222222';
vi.stubGlobal('matchMedia', () => ({ matches: true }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

function Observer() {
  useWalletToasts();
  return null;
}

afterEach(() => {
  vi.clearAllMocks();
});

it('silently restores a wallet and announces one account change', () => {
  const root = createRoot(document.createElement('div'));
  function render(status: string, address: string) {
    Object.assign(account, { status, address });
    act(() => root.render(<Observer />));
  }
  render('disconnected', '');
  render('reconnecting', first);
  render('connected', first);
  expect(toast.success).not.toHaveBeenCalled();
  render('connected', second);
  render('connected', second);
  expect(toast.success).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('account changed'), expect.anything());
  act(() => root.unmount());
});

it('announces a fresh connection once and skips a same-address reconnect', () => {
  notifyWalletConnected(first);
  notifyWalletConnected(first);
  expect(toast.success).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Wallet connected'), expect.objectContaining({
    duration: 3000, position: 'top-center',
  }));
});

it('shares one notice between two tabs with independent module state', async () => {
  vi.resetModules();
  const otherTab = await import('./use-wallet-toasts');
  notifyWalletConnected(second);
  otherTab.notifyWalletConnected(second);
  expect(toast.success).toHaveBeenCalledTimes(1);
});
