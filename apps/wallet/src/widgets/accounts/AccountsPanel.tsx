'use client';

/**
 * The accounts body, shared by the phone sheet and the desktop popover under the header's
 * account control. The phone draws the account rows in one group (its header carries the
 * Settings glyph). The desktop popover has no header of its own: it draws the identity with
 * the address strip, the total with its eye, the round actions, the account rows and the
 * Settings row (with the dot while a setting stands away from its default).
 */
import { useState, type ReactNode } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  Settings,
} from 'lucide-react';
import {
  AddressPill,
  ListRow,
  Button,
  ButtonPair,
  Dialog,
  IconButton,
  Notice,
  TextField,
} from '@/components/ui';
import { Pencil } from 'lucide-react';
import { Dialog as DesktopDialog } from '@/components/ui/overlay';
import { useInterface } from '@/theme/interface';
import type { WalletAccount } from '@/lib/wallet/types';
import { formatAccountTotal } from './accountTotal';
import { W } from './wording';
import { AccountFigure } from './AccountFigure';
import { getAvatarPath as getAccountAvatar } from '@/lib/avatar';
import { SettingsGroup } from '@/widgets/settings/SettingsGroup';
import { FOCUS, FOCUS_INSET, TYPE, maskFigure } from '@/components/ui/kit-styles';
import { usePaxPriceQuery, usePortfolioQuery } from '@/lib/queries';
import { KitAvatar } from '@/widgets/shell/kit';
import { addressInRows, useCopyAddress, type AccountFacts } from './accountFacts';

export interface AccountsPanelLabels {
  copyAddress: string;
  settings: string;
  totalBalance: string;
  showTotal: string;
  hideTotal: string;
  actions: string;
  send: string;
  receive: string;
  swap: string;
}

export interface AccountsPanelProps {
  facts: Pick<AccountFacts, 'loading' | 'name' | 'address' | 'custody' | 'avatarSrc'>;
  labels: AccountsPanelLabels;
  onOpenDetails(): void;
  onCopied?(): void;
  accounts?: readonly WalletAccount[];
  activeId?: string;
  onSelectAccount?(id: string): Promise<void>;
  onRenameAccount?(id: string, name: string): Promise<void>;
  /** The "Add or connect wallet" row, last in the account group. */
  addRow?: ReactNode;
  /** Desktop only. */
  desktop?: {
    settingsDot: boolean;
    onOpenSettings(): void;
    onAction(action: 'send' | 'receive' | 'swap'): void;
  };
}

/** First 6 … last 4 in mono, then the custody word. */
/**
 * The account's second line: the short address, then the custody kind when one is given. Each part
 * keeps its words whole; when the line is too narrow the kind moves to its own line (never "…").
 */
export function AccountSub({ address, custody }: { address: string; custody?: string }) {
  return (
    <>
      <span className="whitespace-nowrap font-mono">{addressInRows(address) || '\u2014'}</span>
      {custody ? (
        <>
          {' \u00b7 '}
          <span className="inline-block">{custody}</span>
        </>
      ) : null}
    </>
  );
}

const SHIMMER = 'rounded-full bg-[var(--color-overlay-shimmer-strong)]';

function Loading() {
  return (
    <div
      aria-hidden="true"
      data-accounts-loading=""
      className="flex flex-col gap-px overflow-hidden rounded-inset"
    >
      <span className="flex min-h-18 items-center gap-3 bg-pax-card px-4">
        <span className={`size-10 shrink-0 ${SHIMMER}`} />
        <span className="flex flex-1 flex-col gap-2">
          <span className={`h-3 w-30 ${SHIMMER}`} />
          <span className={`h-3 w-20 ${SHIMMER}`} />
        </span>
      </span>
      <span className="flex min-h-14 items-center bg-pax-card px-4">
        <span className={`h-3 w-30 ${SHIMMER}`} />
      </span>
    </div>
  );
}

/** The total of the account (the portfolio's sum), or — while it is not known. */
function useAccountTotal(address: string): string | null {
  const portfolio = usePortfolioQuery(address || undefined);
  const price = usePaxPriceQuery();
  return formatAccountTotal(portfolio.data, price.data?.latest);
}

function RoundAction({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon: ReactNode;
  onPress(): void;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      className={`flex min-w-0 flex-1 flex-col items-center gap-2 rounded-control text-pax-light ${FOCUS}`}
    >
      <span
        aria-hidden="true"
        className="flex size-hit items-center justify-center rounded-full bg-pax-accent text-pax-on-accent [&>svg]:size-glyph"
      >
        {icon}
      </span>
      <span className={`truncate ${TYPE.caption}`}>{label}</span>
    </button>
  );
}

function DesktopIdentity({
  facts,
  labels,
  onCopied,
}: {
  facts: AccountsPanelProps['facts'];
  labels: AccountsPanelLabels;
  onCopied?(): void;
}) {
  const [hidden, setHidden] = useState(false);
  const total = useAccountTotal(facts.address);
  return (
    <div className="flex flex-col gap-4" data-accounts-identity="">
      <div className="flex min-w-0 items-center gap-3">
        <KitAvatar src={facts.avatarSrc} name={facts.name} size={40} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className={`truncate text-pax-light ${TYPE.bodyStrong}`}>{facts.name}</span>
        </div>
      </div>
      {/* The kit's address piece: the short form, the whole pill copies the full address. */}
      {facts.address ? (
        <div data-address-strip="">
          <AddressPill
            address={facts.address}
            display={addressInRows(facts.address)}
            label={labels.copyAddress}
            onCopied={onCopied}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1">
        <span className={`text-pax-subtle ${TYPE.footnote}`}>{labels.totalBalance}</span>
        <div className="flex items-center gap-2">
          {/* The kit's fitting figure: steps down the ramp, then K/M/B/T; never cut by an ellipsis. */}
          <span data-accounts-total="" className="min-w-0 flex-1 text-pax-off-white">
            <AccountFigure value={total === null ? '—' : hidden ? maskFigure('total') : total} />
          </span>
          <button
            type="button"
            aria-label={hidden ? labels.showTotal : labels.hideTotal}
            aria-pressed={hidden}
            onClick={() => setHidden((value) => !value)}
            className={`flex size-hit shrink-0 items-center justify-center rounded-full text-pax-subtle hover:text-pax-light ${FOCUS}`}
          >
            {hidden ? (
              <EyeOff aria-hidden="true" className="size-glyph" />
            ) : (
              <Eye aria-hidden="true" className="size-glyph" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function AccountListRow({
  account,
  selected,
  custody,
  onSelect,
  onRename,
}: {
  account: Pick<WalletAccount, 'id' | 'name' | 'address'>;
  selected: boolean;
  custody?: string;
  onSelect(): void;
  onRename(): void;
}) {
  const total = useAccountTotal(account.address);
  return (
    <div className="flex min-h-row flex-wrap items-center gap-2 bg-pax-raised-card pe-2">
      <span data-account-row="" className="contents">
        <button
          type="button"
          aria-current={selected || undefined}
          onClick={onSelect}
          className={`flex min-h-row min-w-0 flex-1 basis-32 flex-wrap items-center gap-2 px-2 py-2 text-left ${FOCUS_INSET}`}
        >
          <span className="relative shrink-0">
            <KitAvatar src={getAccountAvatar(account.address)} name={account.name} size={40} />
            {selected ? (
              <Check
                aria-hidden="true"
                className="absolute bottom-0 end-0 size-icon-sm rounded-full bg-pax-raised-card text-pax-action-text"
              />
            ) : null}
          </span>
          <span className="min-w-0 flex-1 basis-32">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span
                title={account.name}
                className="min-w-0 flex-1 basis-16 truncate text-body font-medium text-pax-primary"
              >
                {account.name}
              </span>
              <span
                data-account-row-total=""
                className="w-24 min-w-0 max-w-full shrink-0 text-pax-primary"
              >
                <AccountFigure value={total ?? '—'} row />
              </span>
            </span>
            <span className="block text-caption text-pax-secondary">
              <AccountSub address={account.address} custody={custody} />
            </span>
          </span>
        </button>
      </span>
      <IconButton className="ms-auto" label={`${W.rename}: ${account.name}`} onClick={onRename}>
        <Pencil />
      </IconButton>
    </div>
  );
}

export function AccountsPanel({
  facts,
  labels,
  onOpenDetails,
  onCopied,
  addRow,
  desktop,
  accounts,
  activeId,
  onSelectAccount,
  onRenameAccount,
}: AccountsPanelProps) {
  const { copied, copy } = useCopyAddress(facts.address, onCopied);
  const interfaceName = useInterface();
  const [discardRename, setDiscardRename] = useState(false);
  const [notice, setNotice] = useState('');
  const [renaming, setRenaming] = useState<Pick<WalletAccount, 'id' | 'name'> | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const list =
    accounts ??
    (facts.address ? [{ id: facts.address, name: facts.name, address: facts.address }] : []);
  const select = async (id: string) => {
    if (busy) return;
    if (id === (activeId ?? facts.address)) {
      onOpenDetails();
      return;
    }
    if (!onSelectAccount) {
      setNotice(W.switchUnavailable);
      return;
    }
    setNotice('');
    setBusy(true);
    try {
      await onSelectAccount(id);
    } catch {
      setNotice(W.switchFailed);
    } finally {
      setBusy(false);
    }
  };
  const rename = async () => {
    if (!renaming || !name.trim() || !onRenameAccount || busy) return;
    setNotice('');
    setBusy(true);
    try {
      await onRenameAccount(renaming.id, name.trim());
      setRenaming(null);
    } catch {
      setNotice(W.renameFailed);
    } finally {
      setBusy(false);
    }
  };
  const closeRename = () => {
    if (busy) return;
    if (renaming && name !== renaming.name) setDiscardRename(true);
    else setRenaming(null);
  };
  const renameBody = (
    <>
      <TextField
        label={W.name}
        value={name}
        onChange={(event) => setName(event.target.value)}
        readOnly={busy}
      />
      {notice ? <Notice tone="error">{notice}</Notice> : null}
    </>
  );
  const renameFooter = (
    <ButtonPair>
      <Button variant="secondary" disabled={busy} onClick={closeRename}>
        {W.cancel}
      </Button>
      <Button
        disabled={!name.trim()}
        loading={busy}
        busyLabel={W.saving}
        onClick={() => void rename()}
      >
        {W.save}
      </Button>
    </ButtonPair>
  );
  const rows = (
    <>
      <SettingsGroup>
        {list.map((account) => (
          <AccountListRow
            key={account.id}
            account={account}
            selected={account.id === (activeId ?? facts.address)}
            custody={accounts ? undefined : facts.custody}
            onSelect={() => void select(account.id)}
            onRename={() => {
              if (!onRenameAccount) {
                setNotice(W.renameUnavailable);
                return;
              }
              setNotice('');
              setRenaming(account);
              setName(account.name);
            }}
          />
        ))}
        {desktop ? null : (
          <ListRow
            kind="action"
            title={labels.copyAddress}
            icon={copied ? <Check data-copied="" /> : <Copy />}
            onClick={() => void copy()}
            disabled={!facts.address}
          />
        )}
        {addRow ?? null}
      </SettingsGroup>
      {notice && !renaming ? <Notice tone="info">{notice}</Notice> : null}
      {interfaceName === 'desktop' ? (
        <DesktopDialog
          open={renaming !== null}
          onClose={closeRename}
          title={W.rename}
          footer={renameFooter}
        >
          {renameBody}
        </DesktopDialog>
      ) : (
        <Dialog
          open={renaming !== null}
          onClose={closeRename}
          title={W.rename}
          closeDisabled={busy}
          footer={renameFooter}
        >
          {renameBody}
        </Dialog>
      )}
      <Dialog
        open={discardRename}
        onClose={() => setDiscardRename(false)}
        title={W.discardChanges}
        description={W.leaveBody}
        footer={
          <ButtonPair destructive>
            <Button variant="secondary" onClick={() => setDiscardRename(false)}>
              {W.stay}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setDiscardRename(false);
                setRenaming(null);
              }}
            >
              {W.leave}
            </Button>
          </ButtonPair>
        }
      >
        <span />
      </Dialog>
    </>
  );

  if (!desktop) {
    return (
      <div
        className="flex flex-col gap-4 px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-2"
        data-accounts-sheet=""
      >
        {facts.loading ? <Loading /> : rows}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 p-4" data-accounts-sheet="" data-accounts-panel="">
      {facts.loading ? (
        <Loading />
      ) : (
        <>
          <DesktopIdentity facts={facts} labels={labels} onCopied={onCopied} />
          <div role="group" aria-label={labels.actions} className="flex gap-2">
            <RoundAction
              label={labels.send}
              icon={<ArrowUpRight />}
              onPress={() => desktop.onAction('send')}
            />
            <RoundAction
              label={labels.receive}
              icon={<ArrowDownLeft />}
              onPress={() => desktop.onAction('receive')}
            />
            <RoundAction
              label={labels.swap}
              icon={<ArrowLeftRight />}
              onPress={() => desktop.onAction('swap')}
            />
          </div>
          {rows}
        </>
      )}
      {/* Settings stands in its own row group (the group's surface sets it apart, no rule). */}
      <div data-settings-entry="">
        <SettingsGroup>
          <ListRow
            kind="nav"
            label={labels.settings}
            icon={<SettingsGlyphWithDot dot={desktop.settingsDot} />}
            title={labels.settings}
            onClick={desktop.onOpenSettings}
          />
        </SettingsGroup>
      </div>
    </div>
  );
}

/** The Settings glyph; a dot in the accent role marks a setting away from its default. */
export function SettingsGlyphWithDot({ dot }: { dot: boolean }) {
  return (
    <span className="relative inline-flex" data-settings-dot={dot ? '' : undefined}>
      <Settings aria-hidden="true" className="size-glyph" />
      {dot ? (
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -top-0.5 size-dot rounded-full bg-pax-accent"
        />
      ) : null}
    </span>
  );
}
