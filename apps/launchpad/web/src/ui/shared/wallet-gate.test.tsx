// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('wagmi', async (load) => ({
  ...(await load<typeof import('wagmi')>()),
  useAccount: () => ({ address: undefined, isConnected: false, chainId: undefined }),
}));
// The dialog itself is the shell's; here only the gate's own action is under test.
vi.mock('@/shell/sign-in-modal', () => ({ default: () => null }));

const { default: WalletGate } = await import('./wallet-gate');
const { closeAuthModal, useAuthModal } = await import('@/shell/auth-modal-store');

let authReason: string | null = null;
function AuthProbe() {
  authReason = useAuthModal().reason;
  return null;
}

let mounted: { root: Root; container: HTMLDivElement } | null = null;
afterEach(() => {
  act(() => closeAuthModal());
  if (!mounted) return;
  act(() => { mounted!.root.unmount(); });
  mounted.container.remove();
  mounted = null;
});

const classes = (node: Element) => (node.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

describe('wallet gate', () => {
  it('walletGateActionIsTheAccentAction', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { root, container };
    act(() => { root.render(<><WalletGate message="Connect wallet to see your rewards">Rewards</WalletGate><AuthProbe /></>); });

    expect(container.textContent).not.toContain('Rewards');
    const action = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.trim() === 'Connect wallet')!;
    expect(action).toBeDefined();
    // The accent main action: 40 px, accent fill, dark text, the control radius.
    expect(classes(action)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent', 'h-10', 'min-h-10', 'rounded-sm']));
    expect(classes(action)).not.toContain('bg-surface-inverse');
    expect(classes(action)).not.toContain('text-canvas');
    expect(action.hasAttribute('data-waiting')).toBe(false);
    // A waiting or disabled action keeps the accent and its dark text, at reduced strength.
    expect(classes(action)).toEqual(expect.arrayContaining(['data-waiting:opacity-60', 'disabled:bg-accent', 'disabled:text-on-accent', 'disabled:opacity-60']));
    expect(classes(action).filter(name => /^(disabled|aria-disabled):(text-text|bg-surface|bg-accent-soft)/.test(name))).toEqual([]);
    expect(classes(action).some(name => /outline-none/.test(name))).toBe(false);

    // Pressing it opens the shared sign-in dialog with the gate's reason, and it waits on that dialog.
    act(() => { action.click(); });
    expect(authReason).toBe('Connect wallet to see your rewards');
    expect(action.hasAttribute('data-waiting')).toBe(true);
    expect(classes(action)).toContain('bg-accent');
  });
});
