// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { AccountDetailsView, UNIFIED_ACCOUNT_PATH } from './AccountDetails';
import { AccountsSheetView, accountsHeader } from './AccountsSheet';
import { settingsAwayFromDefault } from './settingsChanged';
import { AccountsPanel, type AccountsPanelLabels } from './AccountsPanel';
import { ListRow } from '@/components/ui';
import type { ListedAccount } from '@/wallet/WalletProvider';
import {
  accountEditPage,
  accountKindLabel,
  addressInRows,
  addressShort,
  COPIED_TICK_MS,
  custodyWord,
} from './accountFacts';

vi.mock('@/lib/queries', () => ({
  usePortfolioQuery: () => ({
    data: {
      native_balance: { balance_raw: '0' },
      token_holdings: [{ value_usd: '12345679013.73' }],
    },
  }),
  usePaxPriceQuery: () => ({ data: { latest: 0 } }),
}));

const ADDRESS = '0x1234567890abcdef1234567890abcdef12345678';
const facts = {
  loading: false,
  name: 'Account 1',
  address: ADDRESS,
  custody: 'Self-custody',
  avatarSrc: '/avatar.png',
  email: 'owner@example.test',
  mode: 'embedded',
};

const PANEL_LABELS: AccountsPanelLabels = {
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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubClipboard() {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  return writeText;
}

function buttonWith(view: Mounted, text: string): HTMLButtonElement {
  const button = view
    .all<HTMLButtonElement>('button')
    .find((entry) => entry.textContent?.includes(text));
  expect(button, `button containing ${text}`).toBeDefined();
  return button!;
}

async function press(view: Mounted, button: HTMLElement) {
  button.setAttribute('data-press', '');
  try {
    await view.click('[data-press]');
  } finally {
    button.removeAttribute('data-press');
  }
}

test('address forms and custody words', () => {
  expect(addressInRows(ADDRESS)).toBe('0x1234\u20265678');
  expect(addressShort(ADDRESS)).toBe('0x123456\u2026345678');
  expect(custodyWord('embedded')).toBe('Managed');
  expect(custodyWord('local')).toBe('Self-custody');
  expect(custodyWord('injected', 'Browser X')).toBe('Browser X');
  expect(custodyWord(null)).toBe('Browser wallet');
});

test('the accounts sheet holds its rows in one group, copies with a 1.2 s check, opens details', async () => {
  const writeText = stubClipboard();
  const opened: string[] = [];
  const onCopied = vi.fn();
  const view = await mount(
    <AccountsSheetView
      facts={facts}
      copyLabel="Copy address"
      onOpenDetails={() => opened.push('details')}
      onCopied={onCopied}
    />
  );
  try {
    expect(view.container.textContent).toContain('Account 1');
    expect(view.container.textContent).toContain('0x1234\u20265678 · Self-custody');
    expect(view.all('[data-accounts-sheet] section')).toHaveLength(1);
    expect(COPIED_TICK_MS).toBe(1200);
    expect(view.container.textContent).not.toContain('Add or connect wallet');
    expect(view.query('[data-copied]')).toBeNull();
    await press(view, buttonWith(view, 'Copy address'));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(ADDRESS);
    expect(onCopied).toHaveBeenCalledTimes(1);
    expect(view.query('[data-copied]')).not.toBeNull();
    await view.until(() => view.query('[data-copied]') === null, 'tick cleared');
    await view.click('[data-account-row] button');
    expect(opened).toEqual(['details']);
  } finally {
    await view.unmount();
  }
});

test('the "Add or connect wallet" row closes the account group and opens its page', async () => {
  const opened: string[] = [];
  const view = await mount(
    <AccountsPanel
      facts={facts}
      labels={PANEL_LABELS}
      onOpenDetails={() => opened.push('details')}
      addRow={
        <ListRow kind="nav" title="Add or connect wallet" onClick={() => opened.push('add')} />
      }
    />
  );
  try {
    expect(view.all('[data-accounts-sheet] section')).toHaveLength(1);
    const rows = view.all('[data-accounts-sheet] [data-ui="row-group"] > *');
    expect(rows.at(-1)?.textContent).toContain('Add or connect wallet');
    await press(view, buttonWith(view, 'Add or connect wallet'));
    expect(opened).toEqual(['add']);
  } finally {
    await view.unmount();
  }
});

test('the accounts sheet shows a skeleton while the wallet loads', async () => {
  const view = await mount(
    <AccountsSheetView
      facts={{ ...facts, loading: true }}
      copyLabel="Copy address"
      onOpenDetails={() => undefined}
    />
  );
  try {
    expect(view.query('[data-accounts-loading]')).not.toBeNull();
    expect(view.query('[data-account-row]')).toBeNull();
  } finally {
    await view.unmount();
  }
});

test('a setting away from its default puts a dot on the Settings glyph', () => {
  const base = {
    developerMode: false,
    customRpc: null,
    customNonce: null,
    feeMode: 'auto',
    activeChainId: null,
  } as unknown as Parameters<typeof settingsAwayFromDefault>[0];
  expect(settingsAwayFromDefault(base)).toBe(false);
  expect(settingsAwayFromDefault({ ...base, developerMode: true })).toBe(true);
  expect(settingsAwayFromDefault({ ...base, feeMode: 'priority' })).toBe(true);
  expect(settingsAwayFromDefault({ ...base, customNonce: 7 })).toBe(true);
  const header = accountsHeader(() => undefined, { title: 'Accounts', settings: 'Settings' }, true);
  const [action] = header.trailing as unknown as { icon: unknown; label: string }[];
  expect(typeof action.icon).not.toBe('string');
  expect(action.label).toBe('Settings');
});

test('the accounts header gear pushes the Settings screen', () => {
  const push = vi.fn();
  const header = accountsHeader(push);
  expect(header.variant).toBe('sheet-root');
  expect(header.title).toBe('Accounts');
  const trailing = header.trailing as unknown as { icon: string; label: string; onPress(): void }[];
  expect(trailing.map((entry) => [entry.icon, entry.label])).toEqual([['settings', 'Settings']]);
  trailing[0].onPress();
  expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'settings' });
});

test('account details: explorer path, unified account, copy and sign out', async () => {
  const writeText = stubClipboard();
  const explorer: string[] = [];
  const unified = vi.fn();
  const signOut = vi.fn();
  const view = await mount(
    <AccountDetailsView
      facts={facts}
      labels={{
        copyAddress: 'Copy address',
        explorer: 'View on explorer',
        signOut: 'Sign out',
        signedInAs: 'Signed in as',
      }}
      busy={false}
      signOutError=""
      onExplorer={(path) => explorer.push(path)}
      onUnifiedAccount={unified}
      onSignOut={signOut}
    />
  );
  try {
    // The Address row shows the whole address (it wraps) and copies it with its own control.
    expect(view.container.textContent).toContain(ADDRESS);
    expect(view.container.textContent).toContain('owner@example.test');
    await press(view, buttonWith(view, 'View on explorer'));
    expect(explorer).toEqual([`/address/${ADDRESS}`]);
    await press(view, buttonWith(view, 'Unified account'));
    expect(unified).toHaveBeenCalledTimes(1);
    expect(UNIFIED_ACCOUNT_PATH).toBe('/wallet/account');
    const copyControl = view
      .all<HTMLButtonElement>('button')
      .find((entry) => entry.getAttribute('aria-label') === 'Copy address')!;
    await press(view, copyControl);
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
    await press(view, buttonWith(view, 'Sign out'));
    expect(signOut).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
  }
});

test('account details shows the sign-out error', async () => {
  const view = await mount(
    <AccountDetailsView
      facts={{ ...facts, email: null }}
      labels={{
        copyAddress: 'Copy address',
        explorer: 'View on explorer',
        signOut: 'Sign out',
        signedInAs: 'Signed in as',
      }}
      busy={false}
      signOutError="Sign out failed."
      onExplorer={() => undefined}
      onUnifiedAccount={() => undefined}
      onSignOut={() => undefined}
    />
  );
  try {
    expect(view.text('[role="alert"]')).toContain('Sign out failed.');
    expect(view.container.textContent).not.toContain('Signed in as');
  } finally {
    await view.unmount();
  }
});

test('the total is the kit fitting figure, never cut by an ellipsis', async () => {
  const view = await mount(
    <AccountsPanel
      facts={facts}
      labels={PANEL_LABELS}
      onOpenDetails={() => undefined}
      desktop={{ settingsDot: false, onOpenSettings: () => undefined, onAction: () => undefined }}
    />
  );
  try {
    const total = view.query('[data-accounts-total]');
    expect(total).not.toBeNull();
    expect(total!.querySelector('[data-ui="fit-text"]')).not.toBeNull();
    expect(total!.className).not.toMatch(/\btruncate\b|text-ellipsis/);
    expect(total!.querySelector('.truncate, .text-ellipsis')).toBeNull();
    expect(total!.querySelector('[data-ui="fit-text"]')?.firstChild?.textContent).toBe(
      '$12,345,679,013.73'
    );
  } finally {
    await view.unmount();
  }
});

function accountKindsAndEditPathsNameTheSelectedAccount() {
  const phrase: ListedAccount = {
    id: 'local:0x1234',
    mode: 'local',
    name: 'Savings',
    address: ADDRESS,
    secretId: 'phrase-one',
    kind: 'phrase',
    path: "m/44'/60'/0'/0/0",
    hidden: false,
    lastOfSecret: false,
  };
  const sibling: ListedAccount = { ...phrase, id: 'local:0x5678', name: 'Spending' };
  const another: ListedAccount = {
    ...phrase,
    id: 'local:0x9012',
    secretId: 'phrase-two',
    lastOfSecret: true,
  };
  const imported: ListedAccount = {
    ...another,
    id: 'local:0xabcd',
    secretId: 'key-one',
    kind: 'single-key',
    path: null,
  };
  const embedded: ListedAccount = {
    ...phrase,
    id: 'embedded',
    mode: 'embedded',
    kind: 'embedded',
    secretId: null,
    path: null,
  };
  const accounts = [embedded, phrase, sibling, another, imported];
  expect(accounts.map((account) => accountKindLabel(account, accounts))).toEqual([
    'Email',
    'Recovery phrase 1',
    'Recovery phrase 1',
    'Recovery phrase 2',
    'Imported key',
  ]);
  expect(accountEditPage(phrase)).toBe('edit/0x1234');
  expect(accountEditPage(sibling)).toBe('edit/0x5678');
  expect(accountEditPage(embedded)).toBe('edit/embedded');
}
test(
  accountKindsAndEditPathsNameTheSelectedAccount.name,
  accountKindsAndEditPathsNameTheSelectedAccount
);
