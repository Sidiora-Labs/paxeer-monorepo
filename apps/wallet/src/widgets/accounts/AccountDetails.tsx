'use client';

import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  LogOut,
  Lock,
  ScrollText,
  KeyRound,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useWallet, type ListedAccount } from '@/wallet/WalletProvider';
import { W } from './wording';
import { Button, ListRow, Notice, PhraseGrid, RevealCover, TextField } from '@/components/ui';
import { ReadRow, SettingsGroup } from '@/widgets/settings/SettingsGroup';
import { KitAvatar } from '@/widgets/shell/kit';
import { useFrameInfo, useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useLocale } from '@/providers/LocaleProvider';
import { useProof } from '@/widgets/lock';
import { withProof } from '@/widgets/security/proof-retry';
import { useSecretReveal } from '@/widgets/security/useSecretReveal';
import { scheduleClipboardClear, useSecretCopyFeedback } from '@/widgets/security/SecretPage';
import { DERIVED_KEY_EXPORT_MESSAGES } from '@/lib/locale/derived-key-export-messages';
import { resetStorageForLifecycle } from '@/platform/storage/registry';
import { getAvatarPath } from '@/lib/avatar';
import { fetchPointsBalance } from '@/lib/points';
import { RemoveAccountFlow } from './RemoveAccountFlow';
import { deriveAccountKey } from './derived-key';
import {
  ACCOUNT_WORDS as A,
  accountActionCancelled,
  accountPageId,
  useAccountAccess,
  useAccountFacts,
  useSignOut,
  type AccountFacts,
} from './accountFacts';

export const UNIFIED_ACCOUNT_PATH = '/wallet/account';

export interface AccountDetailsViewProps {
  facts: Pick<AccountFacts, 'loading' | 'name' | 'address' | 'avatarSrc' | 'email' | 'mode'> & {
    hasPhrase?: boolean;
  };
  account?: ListedAccount;
  points?: { label: string; balance: string };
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
  onRenameAccount?(name: string): Promise<void>;
  onHiddenChange?(hidden: boolean): Promise<void>;
  onDirtyChange?(dirty: boolean): void;
}

export function AccountDetailsView(props: AccountDetailsViewProps) {
  const { facts, labels, account, busy, signOutError } = props;
  const [name, setName] = useState(facts.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');
  const running = useRef(false);
  const dirty = account?.mode === 'local' && name !== facts.name;
  useEffect(() => {
    props.onDirtyChange?.(dirty);
    return () => props.onDirtyChange?.(false);
  }, [dirty, props.onDirtyChange]);
  const save = async () => {
    if (!props.onRenameAccount || running.current || busy) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 24) {
      setNameError(A.nameInvalid);
      return;
    }
    running.current = true;
    setSaving(true);
    setError('');
    setNameError('');
    try {
      await props.onRenameAccount(trimmed);
      setName(trimmed);
    } catch (cause) {
      if (!accountActionCancelled(cause)) setNameError(W.renameFailed);
    } finally {
      running.current = false;
      setSaving(false);
    }
  };
  const setHidden = async (hidden: boolean) => {
    if (!props.onHiddenChange || running.current || busy) return;
    running.current = true;
    setSaving(true);
    setError('');
    try {
      await props.onHiddenChange(hidden);
    } catch (cause) {
      if (!accountActionCancelled(cause)) setError(A.hiddenFailed);
    } finally {
      running.current = false;
      setSaving(false);
    }
  };
  const disabled = busy || saving;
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
      <div className="mt-8 flex w-full flex-col gap-6" aria-disabled={disabled || undefined}>
        {account?.mode === 'local' ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <TextField
              label={labels.name ?? W.name}
              value={name}
              maxLength={24}
              readOnly={disabled}
              error={nameError || undefined}
              onChange={(event) => {
                setName(event.target.value);
                setNameError('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void save();
                }
              }}
            />
            <Button
              type="submit"
              loading={saving}
              busyLabel={W.saving}
              disabled={busy || !name.trim() || name.trim().length > 24}
            >
              {A.done}
            </Button>
          </form>
        ) : (
          <SettingsGroup>
            <ReadRow title={labels.name ?? 'Name'} value={facts.name} />
          </SettingsGroup>
        )}
        <SettingsGroup>
          <ListRow
            kind="stacked"
            title={labels.address ?? 'Address'}
            value={facts.address}
            copyLabel={labels.copyAddress}
            onCopied={props.onCopied}
          />
          {account?.kind === 'phrase' && account.path ? (
            <ReadRow
              title={A.path}
              value={<span className="break-all font-mono">{account.path}</span>}
            />
          ) : null}
          {!account && facts.email ? (
            <ReadRow title={labels.signedInAs} value={facts.email} />
          ) : null}
          {props.points ? (
            <ReadRow title={props.points.label} value={props.points.balance} />
          ) : null}
          {!account ? (
            <ListRow
              kind="nav"
              title={labels.unifiedAccount ?? 'Unified account'}
              icon={<Globe />}
              onClick={props.onUnifiedAccount}
              disabled={disabled}
            />
          ) : null}
        </SettingsGroup>
        {facts.address ? (
          <SettingsGroup>
            <ListRow
              kind="nav"
              title={labels.explorer}
              icon={<ExternalLink />}
              trailing={
                <ExternalLink aria-hidden="true" className="size-4 shrink-0 text-pax-tertiary" />
              }
              onClick={() => props.onExplorer(`/address/${facts.address}`)}
              disabled={disabled}
            />
          </SettingsGroup>
        ) : null}
        {error || signOutError ? <Notice tone="error">{error || signOutError}</Notice> : null}
        {facts.mode === 'local' ? (
          <SettingsGroup>
            {account ? (
              <ListRow
                kind="toggle"
                title={A.hide}
                checked={account.hidden}
                disabled={disabled}
                onCheckedChange={(hidden) => void setHidden(hidden)}
              />
            ) : (
              <ListRow
                kind="action"
                title={W.lockNow}
                icon={<Lock />}
                disabled={disabled}
                onClick={props.onLock}
              />
            )}
            {(account ? account.kind === 'phrase' : facts.hasPhrase !== false) ? (
              <ListRow
                kind="nav"
                title={W.showPhrase}
                icon={<ScrollText />}
                disabled={disabled}
                onClick={() => props.onSecret?.('phrase')}
              />
            ) : null}
            {!account || account.kind === 'single-key' || account.kind === 'phrase' ? (
              <ListRow
                kind="nav"
                title={W.showKey}
                icon={<KeyRound />}
                disabled={disabled}
                onClick={() => props.onSecret?.('key')}
              />
            ) : null}
            <ListRow
              kind="destructive"
              title={account ? A.remove : W.removeWallet}
              icon={<Trash2 />}
              disabled={disabled}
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
              disabled={disabled}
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
  const frame = useFrameInfo();
  const { t, p, formatNumber } = useLocale();
  const activeFacts = useAccountFacts();
  const wallet = useWallet();
  const access = useAccountAccess();
  const [removing, setRemoving] = useState(false);
  const [actionError, setActionError] = useState('');
  const { signOut, busy, error } = useSignOut();
  const { pop, toast, openExplorer, setDirty } = shell;
  const page = frame?.route && 'page' in frame.route ? frame.route.page : undefined;
  const id = page?.startsWith('edit/') ? page.slice(5) : null;
  const account = id
    ? wallet.accounts.find((entry) => accountPageId(entry) === id)
    : wallet.activeAccount;
  const facts = account
    ? {
        ...activeFacts,
        name: account.name,
        address: account.address,
        avatarSrc: getAvatarPath(account.address),
        mode: account.mode,
        email: account.mode === 'embedded' ? (wallet.identity?.email ?? null) : null,
      }
    : activeFacts;
  const pointsAddress = account && !facts.loading && frame?.isTop !== false ? account.address : '';
  const [points, setPoints] = useState<{ address: string; balance: number } | null>(null);
  useEffect(() => {
    setPoints(null);
    if (!pointsAddress) return;
    const controller = new AbortController();
    void fetchPointsBalance(pointsAddress, controller.signal).then((balance) => {
      if (!controller.signal.aborted && balance !== null) {
        setPoints({ address: pointsAddress, balance });
      }
    });
    return () => controller.abort();
  }, [pointsAddress]);
  useShellHeader({ variant: 'sheet-pushed', title: account?.name ?? A.editAccount, onBack: pop }, [
    account?.name,
    pop,
  ]);
  const signOutSelected = async () => {
    if (!account || account.mode !== 'embedded') return;
    setActionError('');
    try {
      await wallet.switchAccount(account.id);
      await wallet.signOut();
      resetStorageForLifecycle('logout');
    } catch {
      setActionError(W.signOutFailed);
    }
  };
  if (!account) return <Notice tone="info">{A.missing}</Notice>;
  return (
    <>
      <AccountDetailsView
        key={account.id}
        account={account}
        facts={facts}
        points={
          points?.address === pointsAddress
            ? {
                label: p.points,
                balance: formatNumber(points.balance, { maximumFractionDigits: 20 }),
              }
            : undefined
        }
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
        signOutError={actionError || error}
        onCopied={() => void toast({ title: t.settings.addressCopied })}
        onExplorer={openExplorer}
        onUnifiedAccount={() => window.location.assign(UNIFIED_ACCOUNT_PATH)}
        onSignOut={() => void (account.mode === 'embedded' ? signOutSelected() : signOut())}
        onDirtyChange={setDirty}
        onRenameAccount={async (name) => {
          await access(() => wallet.renameAccount(account.id, name));
          setDirty(false);
          pop();
        }}
        onHiddenChange={(hidden) => access(() => wallet.setAccountHidden(account.id, hidden))}
        onSecret={(kind) => {
          if (kind === 'key' && account.kind === 'phrase') {
            shell.pushSheetPage(`key/${accountPageId(account)}`);
          } else if (account.secretId) {
            shell.pushSheetPage(`secret/${account.secretId}`);
          }
        }}
        onRemove={() => setRemoving(true)}
      />
      {removing ? (
        <RemoveAccountFlow
          open
          account={account}
          lastOnDevice={wallet.accounts.filter((entry) => entry.mode === 'local').length === 1}
          onClose={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false);
            setDirty(false);
            shell.replace({ name: 'accounts' });
          }}
        />
      ) : null}
    </>
  );
}

export function AccountSecretPage({ kind }: { kind?: 'key' } = {}) {
  const shell = useShell();
  const frame = useFrameInfo();
  const wallet = useWallet();
  const proof = useProof();
  const secret = useSecretReveal<string>();
  const { locale } = useLocale();
  const messages = DERIVED_KEY_EXPORT_MESSAGES[locale];
  const { copied, markCopied } = useSecretCopyFeedback(secret.revealed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const page = frame?.route && 'page' in frame.route ? frame.route.page : undefined;
  const keyMode = kind === 'key';
  const id = keyMode
    ? page?.startsWith('key/')
      ? page.slice(4)
      : null
    : page?.startsWith('secret/')
      ? page.slice(7)
      : null;
  const account = wallet.accounts.find(
    (entry) =>
      entry.mode === 'local' && (keyMode ? accountPageId(entry) === id : entry.secretId === id)
  );
  const secretId = account?.secretId;
  const phrase = !keyMode && account?.kind === 'phrase';
  const title = phrase ? W.showPhrase : W.showKey;
  const { pop } = shell;
  useShellHeader({ variant: 'sheet-pushed', title, onBack: pop }, [title, pop]);
  useEffect(() => {
    if (frame && !frame.isTop) secret.hide();
  }, [frame?.isTop, secret.hide]);
  const reveal = async () => {
    if (!secretId || !account || running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    const release = shell.hold('account-secret');
    try {
      const result = await withProof(
        proof,
        phrase ? 'reveal-phrase' : 'reveal-key',
        async (given) => {
          const revealed = await wallet.showSecret(secretId, given);
          if (keyMode && account.kind === 'phrase') {
            if (revealed.kind !== 'phrase') throw new Error('The recovery phrase is unavailable.');
            return deriveAccountKey(revealed.value, account);
          }
          return revealed.value;
        }
      );
      if (result.done) secret.reveal(result.value);
    } catch (cause) {
      if (!accountActionCancelled(cause)) setError(A.secretFailed);
    } finally {
      running.current = false;
      setBusy(false);
      release();
    }
  };
  const copy = async () => {
    if (!secret.value) return;
    try {
      await navigator.clipboard.writeText(secret.value);
      markCopied();
      scheduleClipboardClear();
      shell.toast({ title: A.copied });
    } catch {
      setError(A.secretFailed);
    }
  };
  if (!account) return <Notice tone="info">{A.missing}</Notice>;
  return (
    <div className="flex flex-col gap-4 p-4" data-account-secret="">
      <Notice tone={phrase ? 'warning' : 'error'}>
        {phrase ? A.neverShare : messages.keyWarning}
      </Notice>
      <RevealCover
        revealed={secret.revealed}
        onReveal={() => {
          if (!busy) void reveal();
        }}
        label={A.reveal}
        placeholder={
          phrase ? (
            <PhraseGrid words={Array.from({ length: 12 }, () => '••••••')} readOnly />
          ) : (
            <p className="break-all font-mono text-callout">{'•'.repeat(66)}</p>
          )
        }
      >
        {phrase ? (
          <PhraseGrid words={secret.value?.split(/\s+/) ?? []} readOnly />
        ) : (
          <p className="break-all font-mono text-callout text-pax-primary">{secret.value}</p>
        )}
      </RevealCover>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {secret.revealed ? (
        <>
          <Button
            variant="secondary"
            leading={copied ? <Check /> : <Copy />}
            onClick={() => void copy()}
          >
            {copied ? messages.copied : A.copySecret}
          </Button>
          <Button variant="text" onClick={secret.hide}>
            {A.hideSecret}
          </Button>
        </>
      ) : null}
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? messages.copied : ''}
      </span>
    </div>
  );
}
