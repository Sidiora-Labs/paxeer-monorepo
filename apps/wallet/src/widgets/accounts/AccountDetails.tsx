'use client';

/** Account details: one account's facts and its account-level actions. */
import { ExternalLink, Globe, LogOut, Lock, ScrollText, KeyRound, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useWallet } from '@/wallet/WalletProvider';
import { RemoveWalletFlow } from '@/widgets/security/RemoveWalletFlow';
import { W } from './wording';
import { ListRow, Notice } from '@/components/ui';
import { ReadRow, SettingsGroup } from '@/widgets/settings/SettingsGroup';
import { KitAvatar } from '@/widgets/shell/kit';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useLocale } from '@/providers/LocaleProvider';
import { useAccountFacts, useSignOut, type AccountFacts } from './accountFacts';

/** The unified account page lives outside the shell: a hard load. */
export const UNIFIED_ACCOUNT_PATH = '/wallet/account';

export interface AccountDetailsViewProps {
  facts: Pick<AccountFacts, 'loading' | 'name' | 'address' | 'avatarSrc' | 'email' | 'mode'> & {
    hasPhrase?: boolean;
  };
  labels: {
    copyAddress: string;
    explorer: string;
    signOut: string;
    signedInAs: string;
    name?: string;
    address?: string;
    unifiedAccount?: string;
  };
  busy: boolean;
  signOutError: string;
  onCopied?(): void;
  onExplorer(path: string): void;
  onUnifiedAccount(): void;
  onSignOut(): void;
  onLock?(): void;
  onSecret?(kind: 'phrase' | 'key'): void;
  onRemove?(): void;
}

export function AccountDetailsView(props: AccountDetailsViewProps) {
  const { facts, labels, busy, signOutError } = props;
  if (facts.loading) {
    return (
      <div
        aria-hidden="true"
        data-account-details-loading=""
        className="flex flex-col items-center gap-8 px-4 pt-4"
      >
        <span className="size-16 rounded-full bg-[var(--color-overlay-shimmer-strong)]" />
        <span className="flex w-full flex-col gap-px overflow-hidden rounded-inset">
          {[0, 1, 2].map((row) => (
            <span key={row} className="flex min-h-14 items-center bg-pax-card px-4">
              <span className="h-3 w-30 rounded-full bg-[var(--color-overlay-shimmer-strong)]" />
            </span>
          ))}
        </span>
      </div>
    );
  }
  return (
    <div
      className="flex flex-col items-center px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-4"
      data-account-details=""
    >
      <KitAvatar src={facts.avatarSrc} name={facts.name} size={64} />
      <div className="mt-8 flex w-full flex-col gap-6" aria-disabled={busy || undefined}>
        <SettingsGroup>
          <ReadRow title={labels.name ?? 'Name'} value={facts.name} />
          {/* The full address; the row's copy control copies it (K-29 check, then the toast). */}
          <ListRow
            kind="stacked"
            title={labels.address ?? 'Address'}
            value={facts.address}
            copyLabel={labels.copyAddress}
            onCopied={props.onCopied}
          />
          {facts.email ? <ReadRow title={labels.signedInAs} value={facts.email} /> : null}
          <ListRow
            kind="nav"
            title={labels.unifiedAccount ?? 'Unified account'}
            icon={<Globe />}
            onClick={props.onUnifiedAccount}
            disabled={busy}
          />
        </SettingsGroup>
        <SettingsGroup>
          <ListRow
            kind="nav"
            title={labels.explorer}
            icon={<ExternalLink />}
            trailing={
              <ExternalLink aria-hidden="true" className="size-4 shrink-0 text-pax-tertiary" />
            }
            onClick={() => props.onExplorer(`/address/${facts.address}`)}
            disabled={busy}
          />
        </SettingsGroup>
        {signOutError ? (
          <Notice tone="error" title={labels.signOut}>
            {signOutError}
          </Notice>
        ) : null}
        {facts.mode === 'local' ? (
          <SettingsGroup>
            <ListRow
              kind="action"
              title={W.lockNow}
              icon={<Lock />}
              disabled={busy}
              onClick={props.onLock}
            />
            {facts.hasPhrase !== false ? (
              <ListRow
                kind="nav"
                title={W.showPhrase}
                icon={<ScrollText />}
                disabled={busy}
                onClick={() => props.onSecret?.('phrase')}
              />
            ) : null}
            <ListRow
              kind="nav"
              title={W.showKey}
              icon={<KeyRound />}
              disabled={busy}
              onClick={() => props.onSecret?.('key')}
            />
            <ListRow
              kind="destructive"
              title={W.removeWallet}
              icon={<Trash2 />}
              disabled={busy}
              onClick={props.onRemove}
            />
          </SettingsGroup>
        ) : facts.mode === 'embedded' ? (
          <SettingsGroup>
            <ListRow
              kind="action"
              title={labels.signOut}
              icon={<LogOut />}
              loading={busy}
              disabled={busy}
              onClick={props.onSignOut}
            />
          </SettingsGroup>
        ) : null}
      </div>
    </div>
  );
}

export function AccountDetails() {
  const shell = useShell();
  const { t } = useLocale();
  const facts = useAccountFacts();
  const wallet = useWallet();
  const [removing, setRemoving] = useState(false);
  const { signOut, busy, error } = useSignOut();
  const { pop, toast, openExplorer } = shell;
  useShellHeader({ variant: 'sheet-pushed', title: facts.name, onBack: pop }, [facts.name, pop]);
  const onCopied = useMemo(() => () => void toast({ title: t.settings.addressCopied }), [toast, t]);
  return (
    <>
      <AccountDetailsView
        facts={{ ...facts, hasPhrase: wallet.localState.kind !== 'single-key' }}
        labels={{
          copyAddress: t.settings.copyAddress,
          explorer: t.settings.viewOnExplorer,
          signOut: t.settings.signOut,
          signedInAs: t.settings.signedInAs,
          name: t.settings.name,
          address: t.settings.address,
          unifiedAccount: t.settings.unifiedAccount,
        }}
        busy={busy}
        signOutError={error}
        onCopied={onCopied}
        onExplorer={openExplorer}
        onUnifiedAccount={() => window.location.assign(UNIFIED_ACCOUNT_PATH)}
        onSignOut={() => void signOut()}
        onLock={wallet.lockLocal}
        onSecret={(kind) =>
          shell.pushSheetPage({
            name: 'settings',
            page: kind === 'phrase' ? 'security/recovery-phrase' : 'security/private-key',
          })
        }
        onRemove={() => setRemoving(true)}
      />
      {removing ? <RemoveWalletFlow open onClose={() => setRemoving(false)} /> : null}
    </>
  );
}
