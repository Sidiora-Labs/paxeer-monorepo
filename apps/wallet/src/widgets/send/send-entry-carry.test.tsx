// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ShellRoute } from '@/domains/shell';
import { addContact } from '@/lib/contacts';
import { CHAIN_MISMATCH, useSendFlowRoot, type SendFlow } from './SendFlowProvider';
import type { SendableToken } from './useSendableTokens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TO = '0x00000000000000000000000000000000000000b1';
const PAX: SendableToken = {
  name: 'Paxeer', symbol: 'PAX', decimals: 18, balance: '10',
  balanceRaw: '10000000000000000000', priceUsd: null,
};
const USDX: SendableToken = {
  name: 'Test dollar', symbol: 'USDX', decimals: 6, balance: '5',
  balanceRaw: '5000000', priceUsd: null,
  address: '0x00000000000000000000000000000000000000a1',
};

const ports = vi.hoisted(() => ({
  wallet: {
    chainId: null as number | null,
    status: 'ready', address: '0x0000000000000000000000000000000000000001',
    writeEpoch: 1, isWriteCurrent: () => true,
  },
  account: { address: '0x0000000000000000000000000000000000000001', name: 'Main' },
  accounts: [] as { address: string; name: string }[],
  network: { chainId: 125 },
  assets: { tokens: [] as SendableToken[], loading: false },
  frame: { sheetId: 'entry-test', isTop: true },
  shell: {
    location: { overlay: null },
    pushSheetPage: vi.fn(), setDirty: vi.fn(), pop: vi.fn(),
  },
}));

vi.mock('@/providers/WalletProvider', () => ({
  useWallet: () => ports.wallet,
  useWalletState: () => ({ activeAccount: ports.account, accounts: ports.accounts }),
  useWalletActions: () => ({ send: vi.fn() }),
}));
vi.mock('@/components/NetworkSwitcher', () => ({ useActiveNetwork: () => ports.network }));
vi.mock('@/widgets/shell/useShell', () => ({
  useFrameInfo: () => ports.frame,
  useShell: () => ports.shell,
}));
vi.mock('./useSendableTokens', async (original) => ({
  ...await original<typeof import('./useSendableTokens')>(),
  useSendableTokens: () => ports.assets,
}));
vi.mock('./approval-adapter', () => ({ useReviewedSendRequest: () => vi.fn() }));

let root: Root;
let container: HTMLDivElement;
let flow: SendFlow;
type SendRoute = Extract<ShellRoute, { name: 'send' }>;

function Probe({ route }: { route: SendRoute }) {
  flow = useSendFlowRoot(route);
  return <input aria-label="Recipient" value={flow.state.form.to} readOnly />;
}

async function render(route: SendRoute) {
  await act(async () => { root.render(<StrictMode><Probe route={route} /></StrictMode>); });
}

async function choose(token = PAX) {
  await act(async () => { flow.chooseToken(token); });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.useFakeTimers();
  ports.wallet.chainId = null;
  ports.assets = { tokens: [PAX, USDX], loading: false };
  ports.accounts = [ports.account];
  ports.frame.isTop = true;
  addContact('Wallet B', TO);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.useRealTimers();
});

describe('recipient entry', () => {
  test.each([
    { chainId: null, loading: false },
    { chainId: 125, loading: true },
    { chainId: null, loading: true },
  ])('keeps the recipient before chain or tokens are ready: %j', async ({ chainId, loading }) => {
    ports.wallet.chainId = chainId;
    ports.assets = { tokens: loading ? [] : [PAX, USDX], loading };
    const route: SendRoute = { name: 'send', to: TO };
    await render(route);
    await choose();
    expect(flow.state.form.to).toBe(TO);
    expect(container.querySelector('input')?.value).toBe(TO);
    expect(flow.recipientLabel).toBe('Wallet B');
    expect(ports.shell.pushSheetPage.mock.calls.map(([page]) => page)).toEqual(['to', 'to/amount']);

    // Completing a pending token read must not apply the original empty-token plan over the chosen entry.
    ports.assets = { tokens: [PAX, USDX], loading: false };
    ports.frame.isTop = false;
    await render(route);
    expect(flow.state.form.to).toBe(TO);
    expect(flow.state.selectedToken?.symbol).toBe('PAX');
    expect(ports.shell.pushSheetPage).toHaveBeenCalledTimes(2);
  });

  test('carries the amount with a token chosen before the token list is available', async () => {
    ports.assets = { tokens: [], loading: true };
    await render({ name: 'send', to: TO, amount: '11' });
    await choose();
    expect(flow.state.form).toMatchObject({ to: TO, amount: '11' });
    expect(ports.shell.pushSheetPage).toHaveBeenLastCalledWith('to/amount');
  });

  test('uses the own-account label when the entry matches a held account', async () => {
    ports.accounts.push({ address: TO.toUpperCase(), name: 'Savings' });
    await render({ name: 'send', to: TO });
    await choose();
    expect(flow.recipientLabel).toBe('Savings');
  });

  test('still refuses review until the wallet chain is known', async () => {
    await render({ name: 'send', to: TO });
    await choose();
    await act(async () => { flow.state.form.setAmount('1'); });
    await act(async () => { expect(flow.openReview()).toBe(false); });
    expect(flow.notice).toBe(CHAIN_MISMATCH);
    expect(ports.shell.pushSheetPage).not.toHaveBeenCalledWith('to/amount/review');
  });
});

describe('token entry', () => {
  test.each([false, true])('opens recipient as soon as the token is known (loading=%s)', async (loading) => {
    ports.assets.loading = loading;
    await render({ name: 'send', token: 'pax' });
    expect(flow.resolved).toBe(true);
    expect(ports.shell.pushSheetPage.mock.calls).toEqual([['to']]);
    ports.assets.loading = false;
    ports.frame.isTop = false;
    await render({ name: 'send', token: 'pax' });
    expect(flow.state.selectedToken?.symbol).toBe('PAX');
    ports.frame.isTop = true;
    await render({ name: 'send', token: 'pax' });
    expect(ports.shell.pushSheetPage).toHaveBeenCalledTimes(1);
  });

  test('waits for an unknown token to appear in the list', async () => {
    ports.assets = { tokens: [PAX], loading: true };
    const route: SendRoute = { name: 'send', token: USDX.address };
    await render(route);
    expect(flow.resolved).toBe(false);
    expect(ports.shell.pushSheetPage).not.toHaveBeenCalled();
    ports.assets = { tokens: [PAX, USDX], loading: false };
    await render(route);
    expect(flow.state.selectedToken).toEqual(USDX);
    expect(ports.shell.pushSheetPage.mock.calls).toEqual([['to']]);
  });

  test('waits for the wallet chain only when the entry declares one and retains the mismatch', async () => {
    const route: SendRoute = { name: 'send', token: 'pax', to: TO, chain: '7' };
    await render(route);
    expect(flow.resolved).toBe(false);
    expect(ports.shell.pushSheetPage).not.toHaveBeenCalled();
    ports.wallet.chainId = 125;
    await render(route);
    expect(flow.chainMismatch).toBe('7');
    expect(ports.shell.pushSheetPage).not.toHaveBeenCalled();
  });
});
