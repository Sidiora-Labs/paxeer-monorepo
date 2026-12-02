'use client';

/**
 * The accounts body, shared by the phone sheet and the desktop popover under the header's
 * account control. The phone draws the account rows in one group (its header carries the
 * Settings glyph). The desktop popover has no header of its own: it draws the identity with
 * the address strip, the total with its eye, the round actions, the account rows and the
 * Settings row (with the dot while a setting stands away from its default).
 */
import { useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, Copy, Eye, EyeOff, Settings } from 'lucide-react';
import { AddressPill, FitText, ListRow } from '@/components/ui';
import { SettingsGroup } from '@/widgets/settings/SettingsGroup';
import { FOCUS, TYPE, maskFigure } from '@/components/ui/kit-styles';
import { formatBalance, formatUsd } from '@/lib/format';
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
    <div aria-hidden="true" data-accounts-loading="" className="flex flex-col gap-px overflow-hidden rounded-inset">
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
  if (!portfolio.data) return null;
  const native = Number(formatBalance(portfolio.data.native_balance?.balance_raw || '0', 18, 8)) * (price.data?.latest ?? 0);
  const tokens = (portfolio.data.token_holdings ?? []).reduce(
    (sum, holding) => sum + (holding.value_usd != null ? Number(holding.value_usd) : 0),
    0
  );
  return formatUsd(native + tokens);
}

function RoundAction({ label, icon, onPress }: { label: string; icon: ReactNode; onPress(): void }) {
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
            <FitText size="amount">{total === null ? '—' : hidden ? maskFigure('total') : total}</FitText>
          </span>
          <button
            type="button"
            aria-label={hidden ? labels.showTotal : labels.hideTotal}
            aria-pressed={hidden}
            onClick={() => setHidden((value) => !value)}
            className={`flex size-hit shrink-0 items-center justify-center rounded-full text-pax-subtle hover:text-pax-light ${FOCUS}`}
          >
            {hidden ? <EyeOff aria-hidden="true" className="size-glyph" /> : <Eye aria-hidden="true" className="size-glyph" />}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AccountsPanel({ facts, labels, onOpenDetails, onCopied, addRow, desktop }: AccountsPanelProps) {
  const { copied, copy } = useCopyAddress(facts.address, onCopied);

  const rows = (
    <SettingsGroup>
      <div data-account-row="" className="contents">
        <ListRow
          kind="nav"
          leading={<KitAvatar src={facts.avatarSrc} name={facts.name} size={40} />}
          // The popover column keeps the name and its line on one line each (truncated).
          title={desktop ? <span className="block truncate">{facts.name}</span> : facts.name}
          // The kind wraps rather than being cut; only the name is elided.
          sub={<AccountSub address={facts.address} custody={facts.custody} />}
          size={72}
          onClick={onOpenDetails}
        />
      </div>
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
  );

  if (!desktop) {
    return (
      <div className="flex flex-col gap-4 px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-2" data-accounts-sheet="">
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
            <RoundAction label={labels.send} icon={<ArrowUpRight />} onPress={() => desktop.onAction('send')} />
            <RoundAction label={labels.receive} icon={<ArrowDownLeft />} onPress={() => desktop.onAction('receive')} />
            <RoundAction label={labels.swap} icon={<ArrowLeftRight />} onPress={() => desktop.onAction('swap')} />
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
      {dot ? <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 size-dot rounded-full bg-pax-accent" /> : null}
    </span>
  );
}
