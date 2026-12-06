// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { BROWSER_MESSAGES } from '@/lib/locale/browser-messages';
import type { ConnectWallet } from '@/wallet/connect/runtime';
import { BrowserWidget } from './BrowserWidget';
import { handBrowserAddress, takeBrowserAddress } from './BrowserChrome';

vi.mock('@/wallet/WalletProvider', async (original) => ({
  ...(await original<typeof import('@/wallet/WalletProvider')>()),
  useWallet: () => wallet,
}));
vi.mock('@/wallet/connect/useConnect', () => ({
  useConnect: () => ({ token: () => brokerToken }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let wallet: ConnectWallet;
let brokerToken: string | null;
let root: Root;
let container: HTMLDivElement;
const account = {
  id: 'daily',
  name: 'Daily',
  address: '0x1111111111111111111111111111111111111111',
};

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_PAXEER_BROWSER_API', 'https://browse.paxportwallet.com');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  localStorage.clear();
  takeBrowserAddress();
  wallet = {
    accounts: [account],
    activeAccount: account,
    status: 'ready',
    chainId: 125,
    signMessage: vi.fn(),
    signTypedData: vi.fn(),
    sendTransaction: vi.fn(),
  };
  brokerToken = null;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  takeBrowserAddress();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function render(address?: string) {
  if (address) handBrowserAddress(address);
  await act(async () =>
    root.render(
      <LocaleProvider>
        <BrowserWidget />
      </LocaleProvider>
    )
  );
}

function outside() {
  return [...container.querySelectorAll('button')].find(
    (button) => button.textContent === BROWSER_MESSAGES.en.openOutside
  );
}

test.each(['https://app.hyperpax.xyz/', 'https://paxscan.io/'])(
  'an unavailable browser offers its held catalog address: %s',
  async (address) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const fetcher = vi.spyOn(globalThis, 'fetch');
    await render(address);
    expect(container.textContent).toContain(BROWSER_MESSAGES.en.unavailable);
    expect(container.querySelector<HTMLInputElement>('[aria-label="Website address"]')?.value).toBe(
      address
    );
    expect(outside()).toBeDefined();
    await act(async () => outside()!.click());
    expect(opened).toHaveBeenCalledExactlyOnceWith(address, '_blank', 'noopener,noreferrer');
    expect(fetcher).not.toHaveBeenCalled();
  }
);

test('a broker token without a ready account still offers the held catalog address', async () => {
  brokerToken = 'browser-session-token';
  wallet = { ...wallet, status: 'locked', activeAccount: null };
  await render('https://app.hyperpax.xyz/');
  expect(container.textContent).toContain(BROWSER_MESSAGES.en.unavailable);
  expect(outside()).toBeDefined();
});

test.each([
  undefined,
  'https://example.com/',
  'http://app.hyperpax.xyz/',
  'https://app.hyperpax.xyz.example.com/',
])('no outside button for an absent or disallowed held address: %s', async (address) => {
  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  await render(address);
  expect(container.textContent).toContain(BROWSER_MESSAGES.en.unavailable);
  expect(outside()).toBeUndefined();
  expect(opened).not.toHaveBeenCalled();
});

test('every language has the outside action', () => {
  expect(Object.values(BROWSER_MESSAGES)).toHaveLength(10);
  for (const words of Object.values(BROWSER_MESSAGES))
    expect(words.openOutside.trim()).not.toBe('');
});
