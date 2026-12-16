// @vitest-environment jsdom
import { act, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { CONNECTED_APPS_MESSAGES } from '@/lib/locale/connected-apps-messages';
import { getMessages } from '@/lib/locale/messages';
import { createSiweMessage } from 'viem/siwe';
import { ConnectRuntimeContext } from '@/wallet/connect/useConnect';
import {
  createConnectRuntime,
  type ConnectSession,
  type ConnectWallet,
} from '@/wallet/connect/runtime';
import {
  ConnectedAppsPage,
  connectedAppsPolicy,
  type ConnectedAppSession,
  type ConnectedAppsRuntime,
} from './pages/ConnectedAppsPage';

import { PairDapp, dispatchPairingUri, pairingUri } from './PairDapp';
import type { SettingsPageProps } from './pages/SettingsPageFrame';

let locale: Locale = 'en';
let snapshot: ConnectedAppsRuntime;
const listeners = new Set<() => void>();
const refreshSessions = vi.fn(async () => {});
const revokeSession = vi.fn(async (accountId: string, topic: string) => {
  update({
    accounts: snapshot.accounts.map((account) =>
      account.accountId === accountId
        ? { ...account, sessions: account.sessions.filter((session) => session.topic !== topic) }
        : account
    ),
  });
});
const revokeAllSessions = vi.fn(async () => {
  update({ accounts: snapshot.accounts.map((account) => ({ ...account, sessions: [] })) });
});

vi.mock('@/providers/LocaleProvider', () => ({
  useLocale: () => ({ locale, t: getMessages(locale) }),
}));
vi.mock('@/theme/interface', () => ({ useInterface: () => 'phone' }));
function SessionPage(props: SettingsPageProps) {
  return <ConnectedAppsPage {...props} loadRuntime={loadRuntime} />;
}

const loadRuntime = async () => ({ useConnect: useTestConnect });

function useTestConnect() {
  const connect = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => snapshot
  );
  return connect;
}

let scan: ((text: string) => void) | undefined;
let cameraFailure = false;
let cameraStart: Promise<void> | undefined;
const stopCamera = vi.fn(async () => {});
const clearCamera = vi.fn();
vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    isScanning = false;
    async start(_device: unknown, _options: unknown, onScan: (text: string) => void) {
      scan = onScan;
      if (cameraFailure) throw new Error('Camera permission denied');
      await cameraStart;
      this.isScanning = true;
    }
    async stop() {
      this.isScanning = false;
      await stopCamera();
    }
    clear() {
      clearCamera();
    }
  },
}));

const addressA = `0x${'11'.repeat(20)}`;
const addressB = `0x${'22'.repeat(20)}`;
const uri = `wc:${'ab'.repeat(32)}@2?relay-protocol=irn&symKey=${'cd'.repeat(32)}`;
const words = CONNECTED_APPS_MESSAGES.en;
let view: Mounted | undefined;

function session(
  name: string,
  status: ConnectedAppSession['origin_status'],
  address: string
): ConnectSession {
  return {
    topic: 'shared-topic',
    peer: { name, url: 'https://app.example.test', icons: ['https://app.example.test/icon.png'] },
    origin: 'https://app.example.test',
    origin_status: status,
    accounts: [`eip155:125:${address}`],
    chains: ['eip155:125'],
    methods: ['eth_sendTransaction', 'personal_sign'],
    created_at: '2026-12-01T10:00:00Z',
    last_used_at: '2026-12-02T11:00:00Z',
    expires_at: '2026-12-10T10:00:00Z',
  };
}

function update(changes: Partial<ConnectedAppsRuntime>) {
  snapshot = { ...snapshot, ...changes };
  listeners.forEach((listener) => listener());
}

async function click(text: string) {
  const button = view!.all<HTMLButtonElement>('button').find((item) => item.textContent === text);
  expect(button, text).toBeDefined();
  await act(async () => {
    button!.click();
  });
}

beforeEach(() => {
  locale = 'en';
  scan = undefined;
  cameraFailure = false;
  cameraStart = undefined;
  vi.clearAllMocks();
  snapshot = {
    enabled: true,
    canPair: true,
    loading: false,
    error: null,
    accounts: [
      {
        accountId: 'local:one',
        name: 'Savings',
        address: addressA,
        sessions: [session('Exchange', 'verified', addressA)],
      },
      {
        accountId: 'embedded:two',
        name: 'Daily',
        address: addressB,
        sessions: [session('Market', 'attested', addressB)],
      },
    ],
    refreshSessions,
    revokeSession,
    revokeAllSessions,
  };
});

afterEach(async () => {
  await view?.unmount();
  view = undefined;
  vi.restoreAllMocks();
});

test('lists sessions for every signed-in held account with origin, status, methods and dates', async () => {
  view = await mount(<SessionPage />);
  expect(view.all('article')).toHaveLength(2);
  const cards = view.all('article').map((card) => card.textContent);
  expect(cards[0]).toContain('Exchange');
  expect(cards[0]).toContain('Savings');
  expect(cards[0]).toContain(addressA);
  expect(cards[0]).toContain(words.verified);
  expect(cards[1]).toContain('Market');
  expect(cards[1]).toContain(addressB);
  expect(cards[1]).toContain(words.attested);
  for (const card of cards) {
    expect(card).toContain('https://app.example.test');
    expect(card).toContain('eth_sendTransaction, personal_sign');
    expect(card).toContain(words.connected);
    expect(card).toContain(words.lastUsed);
  }
  expect(view.all('time').map((time) => time.getAttribute('datetime'))).toEqual([
    '2026-12-01T10:00:00Z',
    '2026-12-02T11:00:00Z',
    '2026-12-01T10:00:00Z',
    '2026-12-02T11:00:00Z',
  ]);
  expect(view.all('img, iframe')).toHaveLength(0);
});

test('the production runtime lists, pairs and revokes through the C11 client for each signed-in account', async () => {
  const accounts = [
    { id: 'local:one', name: 'Savings', address: addressA },
    { id: 'embedded:two', name: 'Daily', address: addressB },
    { id: 'local:three', name: 'Unsigned', address: `0x${'33'.repeat(20)}` },
  ];
  const sessions = new Map<string, ConnectSession[]>([
    [addressA, [session('Exchange', 'verified', addressA)]],
    [addressB, [session('Market', 'attested', addressB)]],
  ]);
  const challenges = new Map<string, string>();
  const requests: { method: string; path: string; address: string; body: unknown }[] = [];
  const expiresAt = new Date(Date.now() + 12 * 60 * 60_000).toISOString();
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://broker.example.test');
    const path = url.pathname;
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (path === '/v1/connect/auth/challenge') {
      const issuedAt = new Date();
      const expirationTime = new Date(issuedAt.getTime() + 10 * 60_000);
      const nonce = '12345678';
      const message = createSiweMessage({
        address: body.address,
        domain: 'link.paxportwallet.com',
        uri: 'https://link.paxportwallet.com',
        version: '1',
        chainId: 125,
        nonce,
        issuedAt,
        expirationTime,
      });
      challenges.set(message, body.address);
      return Response.json({ message, nonce, expires_at: expirationTime.toISOString() });
    }
    if (path === '/v1/connect/auth/verify') {
      const address = challenges.get(body.message);
      expect(address).toBeDefined();
      expect(body.signature).toBe('0x1234');
      return Response.json({ address, token: `session-${address}`, expires_at: expiresAt });
    }
    const authorization = new Headers(init?.headers).get('authorization');
    const account = accounts.find((item) => authorization === `Bearer session-${item.address}`);
    expect(account).toBeDefined();
    const address = account!.address;
    requests.push({ method, path, address, body });
    if (path === '/v1/connect/events') {
      return new Response(new ReadableStream<Uint8Array>(), {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }
    if (path === '/v1/connect/sessions' && method === 'GET') {
      return Response.json({ sessions: sessions.get(address) ?? [] });
    }
    if (path === '/v1/connect/pairings' && method === 'POST') {
      return Response.json({ pairing_id: 'pairing-one' });
    }
    if (path.startsWith('/v1/connect/sessions') && method === 'DELETE') {
      const topic = path.slice('/v1/connect/sessions/'.length);
      sessions.set(
        address,
        topic ? sessions.get(address)!.filter((item) => item.topic !== topic) : []
      );
      return new Response(null, { status: 204 });
    }
    throw new Error('Unexpected connection request');
  };
  const wallet: ConnectWallet = {
    accounts,
    activeAccount: accounts[0],
    status: 'ready',
    chainId: 125,
    signMessage: vi.fn(async () => '0x1234' as const),
    signTypedData: vi.fn(),
    sendTransaction: vi.fn(),
  };
  const runtime = createConnectRuntime({
    baseUrl: 'https://broker.example.test',
    fetch: fetcher,
    target: window,
    approval: { ask: async () => false, execute: async (_request, action) => action() },
  });
  try {
    runtime.update(wallet);
    runtime.start();
    view = await mount(
      <ConnectRuntimeContext.Provider value={runtime}>
        <ConnectedAppsPage />
      </ConnectRuntimeContext.Provider>
    );
    await view.until(() => view!.all('article').length === 1);
    await act(async () => runtime.update({ ...wallet, activeAccount: accounts[1] }));
    await view.until(() => view!.all('article').length === 2);
    expect(view.container.textContent).toContain('Savings');
    expect(view.container.textContent).toContain('Daily');
    expect(view.container.textContent).not.toContain('Unsigned');
    expect(wallet.signMessage).toHaveBeenCalledTimes(2);
    expect(requests.filter((item) => item.path === '/v1/connect/sessions')).toEqual([
      { method: 'GET', path: '/v1/connect/sessions', address: addressA, body: undefined },
      { method: 'GET', path: '/v1/connect/sessions', address: addressB, body: undefined },
    ]);

    await view.type('input', uri);
    await click(words.pair);
    expect(requests).toContainEqual({
      method: 'POST',
      path: '/v1/connect/pairings',
      address: addressB,
      body: { uri, source: 'paste' },
    });
    await view.click('article button');
    expect(view.all('article')).toHaveLength(1);
    expect(view.text('article')).toContain('Market');
    expect(requests).toContainEqual({
      method: 'DELETE',
      path: '/v1/connect/sessions/shared-topic',
      address: addressA,
      body: undefined,
    });
    await click(words.revokeAll);
    await click(words.confirmRevoke);
    expect(view.all('article')).toHaveLength(0);
    expect(view.container.textContent).toContain(words.empty);
    expect(
      requests.filter((item) => item.method === 'DELETE' && item.path === '/v1/connect/sessions')
    ).toEqual([
      { method: 'DELETE', path: '/v1/connect/sessions', address: addressA, body: undefined },
      { method: 'DELETE', path: '/v1/connect/sessions', address: addressB, body: undefined },
    ]);
    expect(view.query('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => runtime.stop());
  }
});

test('revokes only the chosen account and topic, even when two accounts share a topic', async () => {
  const notify = vi.fn();
  view = await mount(<SessionPage notify={notify} />);
  await view.click('article button');
  expect(revokeSession).toHaveBeenCalledExactlyOnceWith('local:one', 'shared-topic');
  expect(view.all('article')).toHaveLength(1);
  expect(view.text('article')).toContain('Market');
  expect(notify).toHaveBeenCalledWith(words.revoked);
});

test('revoke all requires confirmation and reaches all signed-in accounts', async () => {
  view = await mount(<SessionPage />);
  await click(words.revokeAll);
  expect(revokeAllSessions).not.toHaveBeenCalled();
  await click(words.cancel);
  expect(revokeAllSessions).not.toHaveBeenCalled();
  await click(words.revokeAll);
  await click(words.confirmRevoke);
  expect(revokeAllSessions).toHaveBeenCalledExactlyOnceWith();
  expect(view.all('article')).toHaveLength(0);
  expect(view.container.textContent).toContain(words.empty);
  expect(snapshot.accounts.every((account) => account.sessions.length === 0)).toBe(true);
});

test('failed revocation preserves the session and permits a retry', async () => {
  const notify = vi.fn();
  revokeSession.mockRejectedValueOnce(new Error('Disconnected'));
  view = await mount(<SessionPage notify={notify} />);
  await view.click('article button');
  expect(view.text('[role="alert"]')).toBe(words.failed);
  expect(view.all('article')).toHaveLength(2);
  expect(notify).not.toHaveBeenCalled();
  await view.click('article button');
  expect(view.query('[role="alert"]')).toBeNull();
  expect(view.all('article')).toHaveLength(1);
});

test('partial revoke-all failure retains the remaining sessions and reports failure', async () => {
  revokeAllSessions.mockImplementationOnce(async () => {
    update({ accounts: [{ ...snapshot.accounts[0], sessions: [] }, snapshot.accounts[1]] });
    throw new Error('Second account unavailable');
  });
  view = await mount(<SessionPage />);
  await click(words.revokeAll);
  await click(words.confirmRevoke);
  expect(view.text('[role="alert"]')).toBe(words.failed);
  expect(view.all('article')).toHaveLength(1);
  expect(view.text('article')).toContain('Market');
});

test('shows loading and errors without claiming there are no connections', async () => {
  snapshot = { ...snapshot, accounts: [], loading: true };
  view = await mount(<SessionPage />);
  expect(view.container.textContent).toContain(words.loading);
  expect(view.container.textContent).not.toContain(words.empty);
  await act(async () => {
    update({ loading: false, error: new Error('Unavailable') });
  });
  expect(view.text('[role="alert"]')).toBe(words.failed);
  expect(view.container.textContent).not.toContain(words.empty);
  await click(words.refresh);
  expect(refreshSessions).toHaveBeenCalledOnce();
});

test('reacts to runtime removal and shows unverified origins and unused sessions plainly', async () => {
  snapshot.accounts[0].sessions[0].origin_status = 'unverified';
  snapshot.accounts[0].sessions[0].last_used_at = null;
  view = await mount(<SessionPage />);
  expect(view.text('article')).toContain(words.unverified);
  expect(view.text('article')).toContain(words.never);
  await act(async () => {
    update({ accounts: snapshot.accounts.slice(1) });
  });
  expect(view.all('article')).toHaveLength(1);
  expect(view.container.textContent).not.toContain(addressA);
});

test('does not offer pairing when disabled or without an active sign-in', async () => {
  snapshot = { ...snapshot, enabled: false };
  view = await mount(<SessionPage />);
  expect(view.container.textContent).toContain(words.unavailable);
  expect(view.query('input')).toBeNull();
  await act(async () => {
    update({ enabled: true, canPair: false });
  });
  expect(view.container.textContent).toContain(words.signIn);
  expect(view.query<HTMLInputElement>('input')?.disabled).toBe(true);
});

test('pasting sends exactly the C11 pairing event and clears the URI', async () => {
  const received = vi.fn();
  window.addEventListener('paxeer:pairing-uri', received);
  try {
    view = await mount(<PairDapp />);
    await view.type('input', `  ${uri}  `);
    await click(words.pair);
    expect(received).toHaveBeenCalledOnce();
    expect((received.mock.calls[0][0] as CustomEvent).detail).toEqual({ uri, source: 'paste' });
    expect(view.query<HTMLInputElement>('input')?.value).toBe('');
    expect(view.text('[role="status"]')).toBe(words.pairSubmitted);
  } finally {
    window.removeEventListener('paxeer:pairing-uri', received);
  }
});

test.each([
  'https://app.example.test',
  'wc:bad@2',
  uri.replace('@2', '@1'),
  uri.replace('irn', 'other'),
  `${uri}&symKey=${'ef'.repeat(32)}`,
])('refuses a malformed pairing URI: %s', async (value) => {
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  view = await mount(<PairDapp />);
  await view.type('input', value);
  await click(words.pair);
  expect(view.text('[role="alert"]')).toBe(words.invalidUri);
  expect(dispatch.mock.calls.some(([event]) => event.type === 'paxeer:pairing-uri')).toBe(false);
});

test('QR scan emits one pairing and releases the camera', async () => {
  const received = vi.fn();
  window.addEventListener('paxeer:pairing-uri', received);
  try {
    view = await mount(<PairDapp />);
    await click(words.scan);
    await view.until(() => scan !== undefined);
    await act(async () => {
      scan!('https://app.example.test');
    });
    expect(view.text('[role="alert"]')).toBe(words.invalidUri);
    expect(received).not.toHaveBeenCalled();
    await act(async () => {
      scan!(uri);
      scan!(uri);
    });
    expect(received).toHaveBeenCalledOnce();
    expect((received.mock.calls[0][0] as CustomEvent).detail).toEqual({ uri, source: 'scan' });
    expect(stopCamera).toHaveBeenCalledOnce();
    expect(clearCamera).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener('paxeer:pairing-uri', received);
  }
});

test('closing during camera startup stops it after startup completes', async () => {
  let release!: () => void;
  cameraStart = new Promise((resolve) => {
    release = resolve;
  });
  view = await mount(<PairDapp />);
  await click(words.scan);
  await view.until(() => scan !== undefined);
  await view.unmount();
  view = undefined;
  await act(async () => {
    release();
    await cameraStart;
  });
  expect(stopCamera).toHaveBeenCalledOnce();
  expect(clearCamera).toHaveBeenCalledOnce();
});

test('camera refusal leaves paste available with translated feedback', async () => {
  cameraFailure = true;
  view = await mount(<PairDapp />);
  await click(words.scan);
  await view.until(() => view!.query('[role="alert"]') !== null);
  expect(view.text('[role="alert"]')).toBe(words.cameraFailed);
  expect(view.query<HTMLInputElement>('input')?.disabled).toBe(false);
});

test('deep-link dispatch preserves its source and valid optional pairing parameters', () => {
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  const value = `${uri}&expiryTimestamp=1796600000`;
  expect(pairingUri(value)).toBe(value);
  expect(dispatchPairingUri(value, 'deeplink')).toBe(true);
  expect((dispatch.mock.calls[0][0] as CustomEvent).detail).toEqual({
    uri: value,
    source: 'deeplink',
  });
});

test.each(SUPPORTED_LOCALES)(
  'connected-app controls and statuses are translated in %s',
  async (language) => {
    locale = language;
    const translated = CONNECTED_APPS_MESSAGES[language];
    expect(Object.keys(translated).sort()).toEqual(Object.keys(words).sort());
    for (const value of Object.values(translated)) expect(value.trim()).not.toBe('');
    if (language !== 'en') {
      for (const key of [
        'title',
        'pairHint',
        'failed',
        'verified',
        'attested',
        'unverified',
        'confirmAll',
      ] as const)
        expect(translated[key]).not.toBe(words[key]);
    }
    view = await mount(<SessionPage />);
    expect(view.container.textContent).toContain(translated.title);
    expect(view.container.textContent).toContain(translated.scan);
    expect(view.container.textContent).toContain(translated.revokeAll);
    expect(view.container.textContent).toContain(translated.verified);
  }
);

test('CSP derives broker and browser HTTPS and WSS origins from the existing public settings', () => {
  const env = {
    NEXT_PUBLIC_PAXEER_CONNECT_API: 'https://broker.example.test',
    NEXT_PUBLIC_PAXEER_BROWSER_API: 'https://browser.example.test',
  };
  const sources = connectedAppsPolicy('test-nonce', env)
    .split(';')
    .find((directive) => directive.trim().startsWith('connect-src '))!
    .trim()
    .split(/\s+/)
    .slice(1);
  expect(sources).toContain('https://broker.example.test');
  expect(sources).toContain('https://browser.example.test');
  expect(sources).toContain('wss://browser.example.test');
  expect(sources).not.toContain('wss://broker.example.test');
  expect(sources).not.toContain('*');
});

test('unset broker and browser settings add no default or wildcard CSP origin', () => {
  const policy = connectedAppsPolicy('test-nonce', {});
  expect(policy).not.toContain('paxportwallet.com');
  expect(policy).not.toContain('example.test');
  expect(
    policy
      .split(';')
      .find((directive) => directive.trim().startsWith('connect-src '))
      ?.trim()
  ).toBe("connect-src 'self' data: blob:");
});

test('an unavailable runtime does not offer pairing or show an empty-session success', async () => {
  view = await mount(
    <ConnectedAppsPage
      loadRuntime={async () => {
        throw new Error('Unavailable');
      }}
    />
  );
  expect(view.text('[role="status"]')).toBe(words.unavailable);
  expect(view.query('form')).toBeNull();
  expect(view.container.textContent).not.toContain(words.empty);
});

test('leaving the page before the runtime loads does not mount its hook', async () => {
  let release!: (module: { useConnect(): ConnectedAppsRuntime }) => void;
  const pending = new Promise<{ useConnect(): ConnectedAppsRuntime }>((resolve) => {
    release = resolve;
  });
  const hook = vi.fn(() => snapshot);
  view = await mount(<ConnectedAppsPage loadRuntime={() => pending} />);
  await view.unmount();
  view = undefined;
  await act(async () => {
    release({ useConnect: hook });
    await pending;
  });
  expect(hook).not.toHaveBeenCalled();
});

test.each([
  'https://broker.example.test/path',
  'https://broker.example.test/?query=one',
  'https://broker.example.test/#fragment',
  'https://user:password@broker.example.test',
  'wss://broker.example.test',
  'not-an-origin',
])('connection configuration refuses non-origin value %s', (value) => {
  for (const setting of ['NEXT_PUBLIC_PAXEER_CONNECT_API', 'NEXT_PUBLIC_PAXEER_BROWSER_API']) {
    expect(() => connectedAppsPolicy('test-nonce', { [setting]: value })).toThrow();
  }
});

test('connection CSP preserves existing RPC policy and admits only the configured services', () => {
  const policy = connectedAppsPolicy('test-nonce', {
    NEXT_PUBLIC_PAXEER_RPC_URL: 'https://rpc.example.test/v1',
    NEXT_PUBLIC_PAXEER_BROWSER_API: 'http://127.0.0.1:3100',
  });
  const sources = policy
    .split(';')
    .find((entry) => entry.trim().startsWith('connect-src '))!
    .trim()
    .split(/\s+/)
    .slice(1);
  expect(sources).toEqual([
    "'self'",
    'data:',
    'blob:',
    'https://rpc.example.test',
    'http://127.0.0.1:3100',
    'ws://127.0.0.1:3100',
  ]);
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("script-src 'self' 'nonce-test-nonce'");
});
