// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { agentConnectionConfiguration } from '@/core/agent-interface';
import { closeAuthModal, useAuthModal } from '@/shell/auth-modal-store';

type Embedded = { wallet: object | null; session: object | null; publicWallet: null; isLoading: boolean; refresh(): void } | null;
type Account = { status: 'connected' | 'disconnected'; isConnected: boolean; connector?: { id: string }; chainId?: number; address?: `0x${string}` };

const state = vi.hoisted(() => ({
  embedded: null as unknown,
  account: { status: 'disconnected', isConnected: false } as unknown,
}));

vi.mock('@/core/wallet-sdk/embedded_sdk/embedded', async importOriginal => ({
  ...(await importOriginal<object>()),
  usePaxeerOptional: () => state.embedded,
}));
vi.mock('wagmi', async importOriginal => ({
  ...(await importOriginal<object>()),
  useAccount: () => state.account,
  usePublicClient: () => undefined,
}));

const { default: AgentsPage } = await import('./agents-page');

let host: HTMLDivElement;
let root: Root | null = null;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = null; host.remove(); closeAuthModal(); });

function AuthState() { return <span>{useAuthModal().open ? 'Sign-in opened' : 'Sign-in closed'}</span>; }

async function show(embedded: Embedded, account: Account) {
  state.embedded = embedded;
  state.account = account;
  if (!root) root = createRoot(host);
  await act(async () => root!.render(<><AgentsPage connection={agentConnectionConfiguration()} /><AuthState /></>));
}

const signedOut: Account = { status: 'disconnected', isConnected: false };
const external: Account = { status: 'connected', isConnected: true, connector: { id: 'injected' }, chainId: 125, address: '0x1111111111111111111111111111111111111111' };
const configured = (session: object | null): Embedded => ({ wallet: {}, session, publicWallet: null, isLoading: false, refresh() {} });
const unconfigured = (session: object | null = null): Embedded => ({ wallet: null, session, publicWallet: null, isLoading: false, refresh() {} });

function signInButton() {
  return Array.from(host.querySelectorAll('button')).find(element => element.textContent?.trim() === 'Sign in with embedded wallet');
}

test('agentsSignedOutOffersSignIn', async () => {
  for (const [label, embedded] of [['no embedded provider', null], ['embedded wallet not configured', unconfigured()], ['embedded wallet configured', configured(null)]] as const) {
    await show(embedded, signedOut);
    expect(host.textContent, label).toContain('Sign in to manage agents');
    expect(host.textContent, label).not.toContain('Agent gateway unavailable');
    const button = signInButton();
    expect(button, label).toBeDefined();
    expect(host.textContent, label).toContain('Sign-in closed');
    await act(async () => button!.click());
    expect(host.textContent, label).toContain('Sign-in opened');
    await act(async () => closeAuthModal());
  }
});

test('agentsUnconfiguredOnlyWhenSignedIn', async () => {
  await show(unconfigured(), signedOut);
  expect(host.textContent).not.toContain('Agent gateway unavailable');
  await show(null, signedOut);
  expect(host.textContent).not.toContain('Agent gateway unavailable');

  await show(null, external);
  expect(host.textContent).toContain('Agent gateway unavailable');
  expect(host.textContent).not.toContain('Sign in to manage agents');
  await show(unconfigured({ user: { id: 'user-1' }, access_token: 'token' }), signedOut);
  expect(host.textContent).toContain('Agent gateway unavailable');
  expect(host.textContent).not.toContain('Sign in to manage agents');
});
