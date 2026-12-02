// @vitest-environment jsdom
import { act, useLayoutEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { mount, type Mounted } from '@/account/test/render';
import type { WalletAccount } from '@/lib/wallet/types';
import { preferencesRepository } from '@/platform/storage/repositories';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShellCore } from '@/widgets/shell/useShell';
import type { ShellCore } from '@/widgets/shell/context';
import { AccountDetailsView } from './AccountDetails';
import { AccountsPanel, type AccountsPanelLabels } from './AccountsPanel';
import { formatAccountTotal } from './accountTotal';
import { compactAccountFigure } from './AccountFigure';
import {
  accountPaletteItems,
  clearAccountsPalette,
  syncPaletteAccount,
  useAccountsPalette,
} from './palette';
import { completeAccountSignIn } from './AccountSignIn';
import { openAccountAction } from './AccountsSheet';
import { W } from './wording';

const first: WalletAccount = {
  id: 'first',
  name: 'Savings',
  address: '0x1234567890abcdef1234567890abcdef12345678',
  kind: 'local',
  derivationPath: '',
  accountIndex: 0,
};
const second: WalletAccount = {
  ...first,
  id: 'second',
  name: 'Spending',
  address: '0xabcdef1234567890abcdef1234567890abcdef12',
  accountIndex: 1,
};
const labels: AccountsPanelLabels = {
  copyAddress: 'Copy address',
  settings: 'Settings',
  totalBalance: 'Total balance',
  showTotal: 'Show total balance',
  hideTotal: 'Hide total balance',
  actions: 'Account actions',
  send: 'Send',
  receive: 'Receive',
  swap: 'Swap',
};
const facts = {
  loading: false,
  name: first.name,
  address: first.address,
  custody: 'Self-custody',
  avatarSrc: '',
  email: null,
  mode: 'local',
};
let view: Mounted | null = null;
let client: QueryClient | null = null;
let core: ShellCore;

function Probe() {
  const shell = useShellCore();
  useLayoutEffect(() => {
    core = shell;
  });
  return null;
}

async function render(children: ReactNode) {
  onlineManager.setOnline(false);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  view = await mount(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
  return view;
}

afterEach(async () => {
  await view?.unmount();
  view = null;
  client?.clear();
  client = null;
  onlineManager.setOnline(true);
  clearAccountsPalette();
});

function missingPricesStayUnknownAndLargeBalancesAreGrouped() {
  preferencesRepository.update((current) => ({ ...current, language: 'en', currency: 'USD' }));
  const portfolio = { native_balance: { balance_raw: '1000000000000000000' }, token_holdings: [] };
  expect(formatAccountTotal(portfolio, undefined)).toBeNull();
  expect(formatAccountTotal(portfolio, null)).toBeNull();
  expect(formatAccountTotal(undefined, 1)).toBeNull();
  expect(formatAccountTotal(portfolio, 0)).toBe('$0.00');
  expect(formatAccountTotal(portfolio, 1e19)).toBe('$10,000,000,000,000,000,000.00');
  expect(formatAccountTotal({ ...portfolio, token_holdings: [{ value_usd: '0.01' }] }, 1e19)).toBe(
    '$10,000,000,000,000,000,000.01'
  );
  expect(formatAccountTotal({ ...portfolio, token_holdings: [{ value_usd: null }] }, 1)).toBeNull();
  expect(compactAccountFigure('$10,000,000,000,000,000,000.00')).toBe('$10,000,000T');
}
test(
  missingPricesStayUnknownAndLargeBalancesAreGrouped.name,
  missingPricesStayUnknownAndLargeBalancesAreGrouped
);

async function signOutAndAccountChangesRemoveThePaletteAddress() {
  function Palette() {
    useAccountsPalette({
      address: first.address,
      name: first.name,
      copyAddress: 'Copy address',
      copied: 'Copied',
    });
    return null;
  }
  await render(<Palette />);
  expect(accountPaletteItems()).toHaveLength(1);
  syncPaletteAccount(second.address);
  expect(accountPaletteItems()).toEqual([]);
  syncPaletteAccount(first.address);
  expect(accountPaletteItems()).toEqual([]);
  clearAccountsPalette();
  expect(accountPaletteItems()).toEqual([]);
}
test(
  signOutAndAccountChangesRemoveThePaletteAddress.name,
  signOutAndAccountChangesRemoveThePaletteAddress
);

async function accountDetailsActionsFollowTheCustodyMode() {
  const events: string[] = [];
  const props = {
    labels: {
      copyAddress: 'Copy address',
      explorer: 'View on explorer',
      signOut: 'Sign out',
      signedInAs: 'Signed in as',
    },
    busy: false,
    signOutError: '',
    onExplorer: () => {},
    onUnifiedAccount: () => {},
    onSignOut: () => events.push('signout'),
    onLock: () => events.push('lock'),
    onSecret: (kind: 'phrase' | 'key') => events.push(kind),
    onRemove: () => events.push('remove'),
  };
  const mounted = await render(<AccountDetailsView {...props} facts={facts} />);
  expect(mounted.container.textContent).not.toContain('Sign out');
  for (const text of ['Lock now', 'Show recovery phrase', 'Show private key', 'Remove wallet']) {
    const button = mounted
      .all<HTMLButtonElement>('button')
      .find((entry) => entry.textContent?.includes(text));
    expect(button).toBeDefined();
    await act(async () => button!.click());
  }
  expect(events).toEqual(['lock', 'phrase', 'key', 'remove']);
  await mounted.unmount();
  view = null;
  const managed = await render(
    <AccountDetailsView
      {...props}
      facts={{ ...facts, mode: 'embedded', email: 'owner@example.test' }}
    />
  );
  expect(managed.container.textContent).toContain('Sign out');
  expect(managed.container.textContent).not.toContain('Lock now');
  expect(managed.container.textContent).not.toContain('Remove wallet');
  expect(managed.container.textContent).not.toContain('Show recovery phrase');
  const button = managed
    .all<HTMLButtonElement>('button')
    .find((entry) => entry.textContent === 'Sign out');
  await act(async () => button!.click());
  expect(events.at(-1)).toBe('signout');
}
test(accountDetailsActionsFollowTheCustodyMode.name, accountDetailsActionsFollowTheCustodyMode);

async function twoAccountsShowTheActiveTickAndUnavailableOperations() {
  const mounted = await render(
    <AccountsPanel
      facts={facts}
      accounts={[first, second]}
      activeId={first.id}
      labels={labels}
      onOpenDetails={() => {}}
    />
  );
  expect(mounted.all('[data-account-row]')).toHaveLength(2);
  expect(mounted.all('[data-account-row] button[aria-current="true"]')).toHaveLength(1);
  expect(mounted.all('[data-account-row-total]')).toHaveLength(2);
  const rows = mounted.all<HTMLButtonElement>('[data-account-row] button');
  await act(async () => rows[1].click());
  expect(mounted.container.textContent).toContain('Account switching is not available yet');
  await mounted.click(`button[aria-label="Rename account: ${first.name}"]`);
  expect(mounted.container.textContent).toContain('Account renaming is not available yet');
  expect(mounted.query('button[aria-current="true"]')?.textContent).toContain(first.name);
}
test(
  twoAccountsShowTheActiveTickAndUnavailableOperations.name,
  twoAccountsShowTheActiveTickAndUnavailableOperations
);

async function selectingAndRenamingUseTheSuppliedAccountOperations() {
  function Accounts() {
    const [accounts, setAccounts] = useState([first, second]);
    const [activeId, setActiveId] = useState(first.id);
    return (
      <AccountsPanel
        facts={facts}
        accounts={accounts}
        activeId={activeId}
        labels={labels}
        onOpenDetails={() => {}}
        onSelectAccount={async (id) => setActiveId(id)}
        onRenameAccount={async (id, name) =>
          setAccounts((current) =>
            current.map((account) => (account.id === id ? { ...account, name } : account))
          )
        }
      />
    );
  }
  const mounted = await render(<Accounts />);
  await act(async () => mounted.all<HTMLButtonElement>('[data-account-row] button')[1].click());
  expect(mounted.query('[aria-current="true"]')?.textContent).toContain(second.name);
  await mounted.click(`button[aria-label="Rename account: ${second.name}"]`);
  const input = document.querySelector<HTMLInputElement>('[data-kit-panel="dialog"] input');
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'Daily spending'
    );
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const save = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-kit-panel="dialog"] button')
  ).find((button) =>
    Array.from(button.querySelectorAll('span')).some(
      (label) => label.textContent === W.save && !label.closest('[aria-hidden="true"], .invisible')
    )
  );
  expect(save).toBeDefined();
  await act(async () => save!.click());
  expect(mounted.query('[aria-current="true"]')?.textContent).toContain('Daily spending');
  expect(document.querySelector('[data-kit-panel="dialog"]')).toBeNull();
}
test(
  selectingAndRenamingUseTheSuppliedAccountOperations.name,
  selectingAndRenamingUseTheSuppliedAccountOperations
);

async function signedInCompletionClosesAllSheetsExactlyOnce() {
  window.history.replaceState(null, '', '/wallet/');
  await render(
    <ShellProvider interface="phone" config={{ hasRoute: () => true, hasPage: () => true }}>
      <Probe />
    </ShellProvider>
  );
  await act(async () => core.openSheet({ name: 'accounts' }));
  await act(async () => core.pushSheetPage('add'));
  let closes = 0;
  const toasts: string[] = [];
  await act(async () =>
    completeAccountSignIn({
      setDirty: (dirty) => core.setDirtyFor(core.location.sheets[0][0].id, dirty),
      closeSheet: (options) => {
        closes++;
        core.closeSheet(options);
      },
      toast: (toast) => {
        toasts.push(toast.title);
        return core.toast(toast);
      },
    })
  );
  await view!.until(() => core.location.sheets.length === 0);
  expect(closes).toBe(1);
  expect(toasts).toEqual(['Signed in']);
}
test(
  signedInCompletionClosesAllSheetsExactlyOnce.name,
  signedInCompletionClosesAllSheetsExactlyOnce
);

async function desktopAccountActionsReplaceThePopoverAndBackReturnsToThePage() {
  for (const action of ['send', 'receive', 'swap'] as const) {
    window.history.replaceState(null, '', '/wallet/?screen=transactions');
    function Actions() {
      const shell = useShellCore();
      return (
        <AccountsPanel
          facts={facts}
          labels={labels}
          onOpenDetails={() => {}}
          desktop={{
            settingsDot: false,
            onOpenSettings: () => {},
            onAction: (choice) => openAccountAction(shell, choice),
          }}
        />
      );
    }
    const mounted = await render(
      <ShellProvider interface="desktop" config={{ hasRoute: () => true, hasPage: () => true }}>
        <Probe />
        <Actions />
      </ShellProvider>
    );
    await act(async () => core.openSheet({ name: 'accounts' }));
    const depth = core.depth;
    const button = mounted
      .all<HTMLButtonElement>('button')
      .find((entry) => entry.textContent === labels[action]);
    await act(async () => button!.click());
    expect(new URL(window.location.href).searchParams.get('screen')).toBe(action);
    expect(core.depth).toBe(depth);
    expect(
      core.location.sheets.some((sheet) => sheet.some((frame) => frame.route.name === 'accounts'))
    ).toBe(false);
    await act(async () => window.history.back());
    await mounted.until(
      () => core.location.sheets.length === 0 && core.location.tab === 'transactions'
    );
    expect(new URL(window.location.href).searchParams.get('screen')).toBe('transactions');
    await mounted.unmount();
    view = null;
    client?.clear();
    client = null;
  }
}
test(
  desktopAccountActionsReplaceThePopoverAndBackReturnsToThePage.name,
  desktopAccountActionsReplaceThePopoverAndBackReturnsToThePage
);
