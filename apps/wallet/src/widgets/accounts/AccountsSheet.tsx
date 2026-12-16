'use client';

/**
 * The accounts sheet (phone) and popover (desktop): the body is `AccountsPanel`. On the phone
 * the header carries the Settings glyph, with a dot while a setting stands away from its
 * default; the desktop popover has no header, so the panel draws its own Settings row.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { ListRow, Notice } from '@/components/ui';
import { DERIVE_ONE_TAP_MESSAGES } from '@/lib/locale/derive-one-tap-messages';
import type { HeaderConfig, ShellApi } from '@/widgets/shell/context';
import { useFrameInfo, useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useLocale } from '@/providers/LocaleProvider';
import { useInterface } from '@/theme/interface';
import { useWallet } from '@/wallet/WalletProvider';
import {
  AccountsPanel,
  AccountSub,
  SettingsGlyphWithDot,
  type AccountsPanelLabels,
} from './AccountsPanel';
import {
  ACCOUNT_WORDS as A,
  accountActionCancelled,
  accountEditPage,
  useAccountAccess,
  useAccountFacts,
  type AccountFacts,
} from './accountFacts';
import { useSettingsAwayFromDefault } from './settingsChanged';
import { useAccountsPalette } from './palette';

export { AccountSub, SettingsGlyphWithDot };

export function openAccountAction(
  shell: Pick<ShellApi, 'replace'>,
  action: 'send' | 'receive' | 'swap'
): void {
  shell.replace({ name: action });
}

const ENGLISH: AccountsPanelLabels = {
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

export interface AccountsSheetViewProps {
  facts: Pick<AccountFacts, 'loading' | 'name' | 'address' | 'custody' | 'avatarSrc'>;
  copyLabel: string;
  onOpenDetails(): void;
  onCopied?(): void;
}

/** The phone body (kept for the cases and callers that name it). */
export function AccountsSheetView({
  facts,
  copyLabel,
  onOpenDetails,
  onCopied,
}: AccountsSheetViewProps) {
  return (
    <AccountsPanel
      facts={facts}
      labels={{ ...ENGLISH, copyAddress: copyLabel }}
      onOpenDetails={onOpenDetails}
      onCopied={onCopied}
    />
  );
}

/** Header of the accounts sheet root: X closes, the Settings glyph pushes Settings (`?screen=settings`). */
export function accountsHeader(
  pushSheetPage: ShellApi['pushSheetPage'],
  labels: { title: string; settings: string } = { title: 'Accounts', settings: 'Settings' },
  dot = false
): HeaderConfig {
  return {
    variant: 'sheet-root',
    title: labels.title,
    trailing: [
      {
        icon: dot ? <SettingsGlyphWithDot dot /> : 'settings',
        label: labels.settings,
        onPress: () => pushSheetPage({ name: 'settings' }),
      },
    ],
  };
}

export function AccountsSheet() {
  const shell = useShell();
  const frame = useFrameInfo();
  const { t, locale } = useLocale();
  const words = DERIVE_ONE_TAP_MESSAGES[locale];
  const facts = useAccountFacts();
  const wallet = useWallet();
  const access = useAccountAccess();
  const [refreshError, setRefreshError] = useState('');
  const [deriving, setDeriving] = useState(false);
  const [deriveFailed, setDeriveFailed] = useState(false);
  const derivePending = useRef(false);
  const phraseAccount =
    wallet.activeAccount?.mode === 'local' && wallet.activeAccount.kind === 'phrase'
      ? wallet.activeAccount
      : wallet.accounts.find((account) => account.mode === 'local' && account.kind === 'phrase');
  const derive = async () => {
    if (derivePending.current || !phraseAccount?.secretId) return;
    derivePending.current = true;
    setDeriving(true);
    setDeriveFailed(false);
    try {
      await access(async () => {
        await wallet.addDerivedAccount(phraseAccount.secretId!);
      });
    } catch (error) {
      if (!accountActionCancelled(error)) setDeriveFailed(true);
    } finally {
      derivePending.current = false;
      setDeriving(false);
    }
  };
  const hold = useRef<(() => void) | null>(null);
  const { hold: holdShell } = shell;
  const onReorderChange = useCallback(
    (editing: boolean) => {
      if (editing && !hold.current) hold.current = holdShell('account-reorder');
      if (!editing) {
        hold.current?.();
        hold.current = null;
      }
    },
    [holdShell]
  );
  useEffect(
    () => () => {
      hold.current?.();
    },
    []
  );
  const refresh = async () => {
    setRefreshError('');
    try {
      await wallet.refreshLocalState();
    } catch {
      setRefreshError(A.unavailable);
    }
  };
  const desktop = useInterface() === 'desktop';
  const { pushSheetPage, toast } = shell;
  const dot = useSettingsAwayFromDefault(frame?.isTop);
  const title = t.settings.accounts;
  const settingsLabel = t.settings.title;
  useShellHeader(accountsHeader(pushSheetPage, { title, settings: settingsLabel }, dot), [
    pushSheetPage,
    title,
    settingsLabel,
    dot,
  ]);
  useAccountsPalette(
    {
      address: facts.address,
      name: facts.name,
      copyAddress: t.settings.copyAddress,
      copied: t.settings.addressCopied,
    },
    {
      accounts: wallet.accounts,
      activeId: wallet.activeAccount?.id,
      select: (id) => access(() => wallet.switchAccount(id)),
    }
  );
  const onCopied = () => void toast({ title: t.settings.addressCopied });
  const labels: AccountsPanelLabels = {
    copyAddress: t.settings.copyAddress,
    settings: settingsLabel,
    totalBalance: t.settings.totalBalance,
    showTotal: t.settings.showTotal,
    hideTotal: t.settings.hideTotal,
    actions: t.settings.accountActions,
    send: t.nav.send,
    receive: t.nav.receive,
    swap: t.nav.swap,
  };
  return (
    <AccountsPanel
      facts={facts}
      listedAccounts={wallet.accounts}
      activeId={wallet.activeAccount?.id}
      onSelectAccount={async (id) => {
        await access(() => wallet.switchAccount(id));
        shell.closeSheet();
      }}
      onEditAccount={(id) => {
        const account = wallet.accounts.find((entry) => entry.id === id);
        if (account) pushSheetPage(accountEditPage(account));
      }}
      onReorderAccounts={(ids) => access(() => wallet.reorderAccounts(ids))}
      onReorderChange={onReorderChange}
      error={
        refreshError ||
        (wallet.localState.migrationError || (wallet.mode === 'local' && wallet.error)
          ? A.unavailable
          : '')
      }
      onRetry={refresh}
      labels={labels}
      onOpenDetails={() => pushSheetPage('account')}
      onCopied={onCopied}
      addRow={
        facts.loading || !wallet.localAvailable ? null : (
          <>
            {phraseAccount?.secretId && (
              <ListRow
                kind="action"
                icon={<Plus aria-hidden="true" />}
                title={words.newAccount}
                loading={deriving}
                disabled={deriving || wallet.busy}
                onClick={() => void derive()}
              />
            )}
            {deriveFailed && <Notice tone="error">{words.failed}</Notice>}
            <ListRow kind="nav" icon={<Plus />} title={A.add} onClick={() => pushSheetPage('add')} />
          </>
        )
      }
      desktop={
        desktop
          ? {
              settingsDot: dot,
              onOpenSettings: () => pushSheetPage({ name: 'settings' }),
              onAction: (action) => {
                openAccountAction(shell, action);
              },
            }
          : undefined
      }
    />
  );
}
