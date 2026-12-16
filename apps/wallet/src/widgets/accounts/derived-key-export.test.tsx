// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { LocaleProvider } from '@/providers/LocaleProvider';
import type { ListedAccount, WalletContextValue } from '@/wallet/WalletProvider';
import type { VaultProof } from '@/lib/wallet/v2/vault';
import { COPY_FEEDBACK_MS } from '@/theme/motion';

const h = vi.hoisted(() => {
  // Keep ethers' module constants and Node crypto in the same byte-array realm.
  const bytes = structuredClone(new Uint8Array()).constructor;
  vi.stubGlobal('Uint8Array', bytes);
  return {
    bytes,
    wallet: {} as Pick<
      WalletContextValue,
      | 'accounts'
      | 'showSecret'
      | 'mode'
      | 'hasLocalWallet'
      | 'localState'
      | 'showLocalPhrase'
      | 'showLocalKey'
    >,
    frame: { route: { name: 'accounts', page: 'key/first' }, isTop: true },
    proof: vi.fn(),
    shell: { interface: 'desktop', pop: vi.fn(), toast: vi.fn(), hold: vi.fn(() => vi.fn()) },
    header: vi.fn(),
  };
});
vi.mock('@/wallet/WalletProvider', () => ({ useWallet: () => h.wallet }));
vi.mock('@/widgets/lock', () => ({ useProof: () => h.proof }));
vi.mock('@/widgets/shell/useShell', async (original) => ({
  ...(await original<typeof import('@/widgets/shell/useShell')>()),
  useShell: () => h.shell,
  useFrameInfo: () => h.frame,
  useShellHeader: h.header,
}));
vi.mock('@/widgets/security/deps', () => ({
  useSecurityDeps: () => ({ wallet: h.wallet, proof: h.proof, shell: h.shell }),
}));

import { AccountDetailsView, AccountSecretPage } from './AccountDetails';
import { SecretPage } from '@/widgets/security/SecretPage';
import { deriveAccountKey } from './derived-key';

const PHRASE = 'test test test test test test test test test test test junk';
const KEY_0 = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const KEY_1 = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const first: ListedAccount = {
  id: 'local:first',
  mode: 'local',
  kind: 'phrase',
  secretId: 'phrase',
  name: 'Account 1',
  address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  path: "m/44'/60'/0'/0/0",
  hidden: false,
  lastOfSecret: false,
};
const second: ListedAccount = {
  ...first,
  id: 'local:second',
  name: 'Account 2',
  path: "m/44'/60'/0'/0/1",
  address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
};
let view: Mounted | null = null;
let writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  vi.stubGlobal('Uint8Array', h.bytes);
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.frame = { route: { name: 'accounts', page: 'key/first' }, isTop: true };
  h.proof.mockReset().mockResolvedValue({ kind: 'pin', pin: '246810' });
  h.wallet = {
    accounts: [first, second],
    mode: 'local',
    hasLocalWallet: true,
    localState: {
      hasWallet: true,
      accounts: [],
      activeId: null,
      address: null,
      kind: 'phrase',
      hasPasskey: false,
      locked: false,
      waitSeconds: 0,
    },
    showSecret: vi.fn(async (_id: string, proof: VaultProof) => {
      if (proof.kind !== 'pin' || proof.pin !== '246810')
        throw Object.assign(new Error('Incorrect PIN'), { code: 'PIN_REFUSED' });
      return { kind: 'phrase' as const, value: PHRASE };
    }),
    showLocalPhrase: vi.fn(async (_proof, receive) => receive(PHRASE)),
    showLocalKey: vi.fn(async (_proof, receive) => receive(KEY_0)),
  };
  writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function render(node: ReactNode) {
  view = await mount(<LocaleProvider>{node}</LocaleProvider>);
  return view;
}
function button(text: string) {
  const found = view!
    .all<HTMLButtonElement>('button')
    .find((entry) => entry.textContent?.trim() === text);
  expect(found, `button ${text}`).toBeDefined();
  return found!;
}
async function click(text: string) {
  await act(async () => button(text).click());
}

test.each(['phrase', 'single-key', 'embedded'] as const)(
  'private key row follows %s custody',
  async (kind) => {
    const account: ListedAccount = {
      ...first,
      kind,
      mode: kind === 'embedded' ? 'embedded' : 'local',
    };
    const onSecret = vi.fn();
    await render(
      <AccountDetailsView
        account={account}
        facts={{ ...account, loading: false, avatarSrc: '', email: null }}
        labels={{
          copyAddress: 'Copy address',
          explorer: 'View on explorer',
          signOut: 'Sign out',
          signedInAs: 'Signed in as',
        }}
        busy={false}
        signOutError=""
        onExplorer={() => undefined}
        onUnifiedAccount={() => undefined}
        onSignOut={() => undefined}
        onSecret={onSecret}
      />
    );
    if (kind === 'embedded') {
      expect(view!.container.textContent).not.toContain('Show private key');
    } else {
      await click('Show private key');
      expect(onSecret).toHaveBeenCalledExactlyOnceWith('key');
      expect(view!.container.textContent?.includes('Show recovery phrase')).toBe(kind === 'phrase');
    }
  }
);

test('derives each account path and checks its address without case sensitivity', () => {
  expect(deriveAccountKey(PHRASE, first)).toBe(KEY_0);
  expect(deriveAccountKey(PHRASE, { ...second, address: second.address.toUpperCase() })).toBe(
    KEY_1
  );
  expect(() => deriveAccountKey(PHRASE, { ...first, address: second.address })).toThrow(
    'does not match'
  );
  expect(() => deriveAccountKey(PHRASE, { ...first, path: null })).toThrow('no derivation path');
});

test('key route selects the account path even when two accounts share a phrase', async () => {
  h.frame.route.page = 'key/second';
  await render(<AccountSecretPage kind="key" />);
  expect(h.wallet.showSecret).not.toHaveBeenCalled();
  expect(h.header.mock.calls.at(-1)?.[0].title).toBe('Show private key');
  await click('Reveal');
  expect(h.proof).toHaveBeenCalledExactlyOnceWith('reveal-key');
  expect(h.wallet.showSecret).toHaveBeenCalledWith('phrase', { kind: 'pin', pin: '246810' });
  expect(view!.container.textContent).toContain(KEY_1);
  expect(view!.container.textContent).not.toContain(KEY_0);
  expect(view!.container.textContent).not.toContain(PHRASE);
  expect(view!.query('[data-tone="error"]')?.textContent).toContain(
    'controls this account and its funds'
  );
  await click('Copy');
  expect(writeText).toHaveBeenCalledExactlyOnceWith(KEY_1);
  expect(button('Copied').querySelector('.lucide-check')).not.toBeNull();
  expect(view!.query('[role="status"][aria-live="polite"]')?.textContent).toBe('Copied');
  await act(async () => vi.advanceTimersByTime(COPY_FEEDBACK_MS));
  expect(button('Copy')).toBeDefined();
  await click('Hide');
  expect(view!.container.textContent).not.toContain(KEY_1);
  await click('Reveal');
  expect(h.proof).toHaveBeenCalledTimes(2);
  await act(async () => window.dispatchEvent(new Event('blur')));
  expect(view!.container.textContent).not.toContain(KEY_1);
});

test('wrong PIN retries the proof and reveals no key on cancellation', async () => {
  h.proof.mockResolvedValueOnce({ kind: 'pin', pin: '999999' }).mockResolvedValueOnce(null);
  await render(<AccountSecretPage kind="key" />);
  await click('Reveal');
  expect(h.proof).toHaveBeenLastCalledWith('reveal-key', {
    previousError: expect.objectContaining({ code: 'PIN_REFUSED' }),
  });
  expect(view!.container.textContent).not.toContain(KEY_0);
  expect(view!.container.textContent).not.toContain(PHRASE);
  expect(view!.container.textContent).not.toContain('Copy');
  expect(writeText).not.toHaveBeenCalled();
});

test('an address mismatch keeps the key covered', async () => {
  h.wallet = { ...h.wallet, accounts: [{ ...first, address: second.address }] };
  await render(<AccountSecretPage kind="key" />);
  await click('Reveal');
  expect(view!.container.textContent).toContain('The secret could not be shown');
  expect(view!.container.textContent).not.toContain(KEY_0);
  expect(view!.container.textContent).not.toContain(PHRASE);
});

test.each(['account phrase', 'settings phrase', 'settings key'] as const)(
  '%s copy confirms only a successful write',
  async (page) => {
    h.frame.route.page = 'secret/phrase';
    const settings = page !== 'account phrase';
    const kind = page === 'settings key' ? 'key' : 'phrase';
    await render(settings ? <SecretPage kind={kind} /> : <AccountSecretPage />);
    await click(
      settings ? (kind === 'phrase' ? 'Reveal recovery phrase' : 'Reveal private key') : 'Reveal'
    );
    writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    await click('Copy');
    expect(button('Copy')).toBeDefined();
    expect(view!.query('[role="status"]')?.textContent).toBe('');
    await click('Copy');
    expect(writeText).toHaveBeenLastCalledWith(kind === 'key' ? KEY_0 : PHRASE);
    expect(button('Copied').querySelector('.lucide-check')).not.toBeNull();
    expect(h.shell.toast).toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(COPY_FEEDBACK_MS));
    expect(button('Copy')).toBeDefined();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(writeText).toHaveBeenLastCalledWith('');
  }
);
