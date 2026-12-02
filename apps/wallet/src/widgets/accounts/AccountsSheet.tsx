'use client';

/**
 * The accounts sheet (phone) and popover (desktop): the body is `AccountsPanel`. On the phone
 * the header carries the Settings glyph, with a dot while a setting stands away from its
 * default; the desktop popover has no header, so the panel draws its own Settings row.
 */
import { useMemo } from 'react';
import { Plus } from 'lucide-react';
import { ListRow } from '@/components/ui';
import type { HeaderConfig, ShellApi } from '@/widgets/shell/context';
import { useFrameInfo, useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useLocale } from '@/providers/LocaleProvider';
import { useInterface } from '@/theme/interface';
import { useWallet, useWalletState } from '@/wallet/WalletProvider';
import { accountOptions } from './AccountChoices';
import {
  AccountsPanel,
  AccountSub,
  SettingsGlyphWithDot,
  type AccountsPanelLabels,
} from './AccountsPanel';
import { useAccountFacts, type AccountFacts } from './accountFacts';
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
  const { t } = useLocale();
  const facts = useAccountFacts();
  const wallet = useWallet();
  const state = useWalletState();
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
  useAccountsPalette({
    address: facts.address,
    name: facts.name,
    copyAddress: t.settings.copyAddress,
    copied: t.settings.addressCopied,
  });
  const onCopied = useMemo(() => () => void toast({ title: t.settings.addressCopied }), [toast, t]);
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
      accounts={state.accounts}
      activeId={state.activeAccount?.id}
      labels={labels}
      onOpenDetails={() => pushSheetPage('account')}
      onCopied={onCopied}
      addRow={
        facts.loading ||
        !accountOptions({
          ...wallet,
          hasLocalWallet: wallet.hasLocalWallet || wallet.localState.hasWallet,
        }).device ? null : (
          <ListRow
            kind="nav"
            icon={<Plus />}
            title={t.settings.addOrConnect}
            onClick={() => pushSheetPage('add')}
          />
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
