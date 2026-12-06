// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import type { ListedAccount } from '@/wallet/WalletProvider';
import { AccountDetailsView } from './AccountDetails';

let view: Mounted | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
});

test.each(['embedded', 'phrase', 'single-key'] as const)(
  '%s account opens its own explorer address',
  async (kind) => {
    const account: ListedAccount = {
      id: kind,
      mode: kind === 'embedded' ? 'embedded' : 'local',
      kind,
      address: '0x1234567890abcdef1234567890abcdef12345678',
      name: 'Account 1',
      secretId: kind === 'embedded' ? null : 'secret',
      path: kind === 'phrase' ? "m/44'/60'/0'/0/0" : null,
      hidden: false,
      lastOfSecret: true,
    };
    const onExplorer = vi.fn();
    view = await mount(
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
        onExplorer={onExplorer}
        onUnifiedAccount={() => undefined}
        onSignOut={() => undefined}
      />
    );
    const row = view
      .all<HTMLButtonElement>('button')
      .find((button) => button.textContent === 'View on explorer');
    expect(row).toBeDefined();
    expect(row!.disabled).toBe(false);
    expect(row!.querySelector('svg.lucide-external-link')).not.toBeNull();
    await act(async () => row!.click());
    expect(onExplorer).toHaveBeenCalledExactlyOnceWith(`/address/${account.address}`);
  }
);

test('the explorer action stays disabled while account details are busy', async () => {
  const onExplorer = vi.fn();
  view = await mount(
    <AccountDetailsView
      facts={{
        loading: false,
        address: '0x1234567890abcdef1234567890abcdef12345678',
        name: 'Account 1',
        avatarSrc: '',
        email: null,
        mode: 'embedded',
      }}
      labels={{
        copyAddress: 'Copy address',
        explorer: 'View on explorer',
        signOut: 'Sign out',
        signedInAs: 'Signed in as',
      }}
      busy
      signOutError=""
      onExplorer={onExplorer}
      onUnifiedAccount={() => undefined}
      onSignOut={() => undefined}
    />
  );
  const row = view
    .all<HTMLButtonElement>('button')
    .find((button) => button.textContent === 'View on explorer');
  expect(row?.disabled).toBe(true);
  await act(async () => row!.click());
  expect(onExplorer).not.toHaveBeenCalled();
});
