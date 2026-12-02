'use client';

import { type ReactNode, useId, useState } from 'react';
import { Check, ChevronRight, ExternalLink, Pencil } from 'lucide-react';
import { cn } from '@/lib/cn';
import { CopyButton } from './controls';
import { Spinner } from './feedback';
import { DIVIDED, FOCUS, FOCUS_INSET, PRESS_SCALE, TYPE } from './kit-styles';
import { Radio } from './controls';
import { Switch } from './primitives';

/* ------------------------------------------------------------------ grouped list card (6.14) */

/**
 * Row group (B-2, K-5): the rows sit in one rounded group (r20; `inset` r24 for settings) on the card fill (the
 * raised card inside a sheet), divided by hairlines that start after the leading media. A row sets where its
 * hairline starts through `--row-divider-inset` (ListRow does this for its leading icon or avatar).
 */
export function ListGroup({
  title,
  eyebrow,
  footnote,
  children,
  role,
  label,
  variant = 'card',
  surface = 'card',
  className,
}: {
  /** Group title in sentence case (13 semibold, secondary), e.g. the fact groups of a review. */
  title?: ReactNode;
  eyebrow?: string;
  footnote?: ReactNode;
  children: ReactNode;
  /** `radiogroup` for tick and radio lists. */
  role?: 'radiogroup' | 'list';
  label?: string;
  /** card: r20; inset: the settings list, r24. */
  variant?: 'card' | 'inset';
  /** card on a page; raised inside a sheet. */
  surface?: 'card' | 'raised';
  className?: string;
}) {
  const eyebrowId = useId();
  return (
    <section className={cn('w-full', className)}>
      {(title || eyebrow) && (
        <h3
          id={eyebrowId}
          data-ui="row-group-title"
          className={cn('mb-2 px-4 text-pax-secondary', title ? cn(TYPE.footnote, 'font-semibold') : TYPE.eyebrow)}
        >
          {title ?? eyebrow}
        </h3>
      )}
      <div
        role={role}
        aria-label={label}
        aria-labelledby={!label && (title || eyebrow) ? eyebrowId : undefined}
        data-ui="row-group"
        className={cn(
          'flex flex-col overflow-hidden [--row-fill:transparent] [--row-radius:0]',
          variant === 'inset' ? 'rounded-inset' : 'rounded-card',
          // The next ladder step over the surface below (`--group-fill`, globals.css); card / raised card by default.
          surface === 'raised'
            ? 'bg-[var(--group-fill,var(--color-raised-card))]'
            : 'bg-[var(--group-fill,var(--color-surface-card))]',
          DIVIDED
        )}
      >
        {children}
      </div>
      {footnote && <p className={cn('mt-2 px-4 text-pax-secondary', TYPE.footnote)}>{footnote}</p>}
    </section>
  );
}

/* ------------------------------------------------------------------ list rows (6.15–6.20 and additions) */

type RowKind = 'nav' | 'value' | 'edit' | 'toggle' | 'radio' | 'tick' | 'destructive' | 'stacked' | 'action';

const ROW_HEIGHT = {
  44: 'min-h-row-compact',
  52: 'min-h-row-settings',
  56: 'min-h-row',
  60: 'min-h-row-option',
  72: 'min-h-row-tall',
  80: 'min-h-20',
} as const;

/** Where the hairline above a row starts: after its leading media (K-5). */
const DIVIDER_AFTER_ICON = '[--row-divider-inset:calc(var(--space-4)+var(--size-glyph)+var(--space-3))]';
const DIVIDER_AFTER_AVATAR = '[--row-divider-inset:calc(var(--space-4)+var(--size-icon-48)+var(--space-3))]';

export function ListRow({
  kind = 'nav',
  title,
  sub,
  icon,
  leading,
  value,
  change,
  checked = false,
  onCheckedChange,
  onClick,
  href,
  name,
  disabled = false,
  loading = false,
  copyLabel = 'Copy',
  onCopied,
  trailing: custom,
  size,
  label,
  className,
}: {
  kind?: RowKind;
  title: ReactNode;
  sub?: ReactNode;
  /** Leading icon 20. */
  icon?: ReactNode;
  /** Leading avatar (profile row, size 80). */
  leading?: ReactNode;
  value?: ReactNode;
  change?: ReactNode;
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  onClick?: () => void;
  href?: string;
  /** Radio group name. */
  name?: string;
  disabled?: boolean;
  loading?: boolean;
  /** Stacked rows copy their value with this label. */
  copyLabel?: string;
  /** Stacked rows: called once the value is on the clipboard. */
  onCopied?: () => void;
  /** Replaces the built-in trailing part of a nav, action or plain row (an external-link mark, a badge). */
  trailing?: ReactNode;
  /** Height (K-6): 44 one line, 52 with a 20 glyph, 72 two lines, 80 with an avatar; 56 is kept for callers. */
  size?: 44 | 52 | 56 | 60 | 72 | 80;
  /** Accessible name of a pressable row when its text is not enough (a provider row). */
  label?: string;
  className?: string;
}) {
  const height = size ?? (leading ? 80 : sub || kind === 'stacked' ? 72 : icon ? 52 : 44);
  const base = cn(
    'flex w-full items-center gap-3 bg-[var(--row-fill,var(--color-surface-card))] px-4 py-2 text-left',
    leading && 'flex-wrap',
    ROW_HEIGHT[height],
    leading ? DIVIDER_AFTER_AVATAR : icon ? DIVIDER_AFTER_ICON : undefined,
    className
  );
  const pressable = cn(
    base,
    FOCUS_INSET,
    'transition-colors motion-reduce:transition-none duration-fast active:bg-pax-state-pressed disabled:cursor-not-allowed'
  );
  // 169 N11: beside an 80 avatar the text column keeps at least --size-text-column-min (in em, so it grows with the
  // text size); below that the row wraps and the text goes under the avatar, so no word is split.
  const titleBlock = (strong = false) => (
    <span className={cn('min-w-0', leading ? 'flex-[1_1_var(--size-text-column-min)]' : 'flex-1')}>
      <span
        className={cn(
          'block break-words',
          strong ? TYPE.bodyStrong : TYPE.body,
          disabled ? 'text-pax-disabled' : 'text-pax-primary'
        )}
      >
        {title}
      </span>
      {sub && <span className={cn('block break-words text-pax-secondary', TYPE.footnote)}>{sub}</span>}
    </span>
  );
  const leadingIcon = icon && (
    <span aria-hidden="true" className={cn('shrink-0 [&_svg]:size-glyph', disabled ? 'text-pax-disabled' : 'text-pax-action-text')}>
      {icon}
    </span>
  );

  if (kind === 'value') {
    return (
      <div data-ui="list-row" className={base}>
        <span className={cn('min-w-0 flex-1 break-words text-pax-secondary', TYPE.body)}>{title}</span>
        {/* A long value shrinks and wraps; it is never cut. */}
        <span className={cn('min-w-0 max-w-2/3 break-words text-right tabular-nums text-pax-primary', TYPE.bodyStrong)}>
          {value}
        </span>
        {change && <span className={cn('shrink-0', TYPE.rowSub)}>{change}</span>}
      </div>
    );
  }

  if (kind === 'stacked') {
    return (
      <div data-ui="list-row" className={cn(base, 'pr-1')}>
        <span className="min-w-0 flex-1">
          <span className={cn('block text-pax-secondary', TYPE.rowSub)}>{title}</span>
          <span className={cn('block break-all tabular-nums text-pax-primary', TYPE.rowSubStrong)}>{value}</span>
        </span>
        {typeof value === 'string' && <CopyButton value={value} label={copyLabel} glyph={16} onCopied={onCopied} />}
      </div>
    );
  }

  if (kind === 'toggle') {
    return (
      <div data-ui="list-row" className={cn(base, 'pr-4')}>
        <Switch
          checked={checked}
          onCheckedChange={(next) => onCheckedChange?.(next)}
          label={typeof title === 'string' ? title : ''}
          description={typeof sub === 'string' ? sub : undefined}
          disabled={disabled}
        />
      </div>
    );
  }

  if (kind === 'radio') {
    return (
      <label data-ui="list-row" className={cn(base, 'cursor-pointer has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-[var(--color-focus-ring)]')}>
        {leadingIcon}
        {titleBlock()}
        <Radio
          name={name ?? 'choice'}
          value={typeof title === 'string' ? title : 'choice'}
          checked={checked}
          disabled={disabled}
          onChange={() => onCheckedChange?.(true)}
        />
      </label>
    );
  }

  const trailing =
    custom !== undefined && !(kind === 'nav' && loading) ? (
      custom
    ) : kind === 'nav' ? (
      <>
        {value && <span className={cn('shrink-0 text-pax-secondary', TYPE.rowSub)}>{value}</span>}
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-pax-tertiary" />
      </>
    ) : kind === 'edit' ? (
      <>
        {value && <span className={cn('shrink-0 text-pax-primary', TYPE.bodyStrong)}>{value}</span>}
        <span aria-hidden="true" className="-mr-3.5 inline-flex size-11 shrink-0 items-center justify-center text-pax-tertiary">
          <Pencil className="size-4" />
        </span>
      </>
    ) : kind === 'tick' ? (
      checked ? <Check aria-hidden="true" className="size-5 shrink-0 text-pax-action-text" strokeWidth={2} /> : null
    ) : loading ? (
      <Spinner size={20} className="text-pax-secondary" />
    ) : null;

  const content =
    kind === 'destructive' ? (
      <>
        {icon && <span aria-hidden="true" className="shrink-0 text-pax-danger [&_svg]:size-5">{icon}</span>}
        <span className={cn('min-w-0 flex-1 break-words text-pax-danger', TYPE.bodyStrong, !icon && 'text-center')}>
          {title}
        </span>
      </>
    ) : kind === 'action' ? (
      <>
        {leadingIcon}
        <span className="min-w-0 flex-1">
          <span className={cn('block break-words', TYPE.bodyStrong, disabled ? 'text-pax-disabled' : 'text-pax-action-text')}>
            {title}
          </span>
          {sub && <span className={cn('block break-words text-pax-secondary', TYPE.rowSub)}>{sub}</span>}
        </span>
        {trailing}
      </>
    ) : (
      <>
        {leading}
        {leadingIcon}
        {kind === 'edit' ? (
          <span className={cn('min-w-0 flex-1 break-words text-pax-secondary', TYPE.body)}>{title}</span>
        ) : (
          titleBlock(Boolean(leading))
        )}
        {kind === 'nav' && loading ? <Spinner size={20} className="text-pax-secondary" /> : trailing}
      </>
    );

  if (href && kind === 'nav') {
    return (
      <a data-ui="list-row" href={href} aria-label={label} className={pressable}>
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      data-ui="list-row"
      role={kind === 'tick' ? 'radio' : undefined}
      aria-checked={kind === 'tick' ? checked : undefined}
      aria-label={label}
      aria-busy={loading || undefined}
      aria-disabled={disabled || loading || undefined}
      disabled={disabled || loading}
      onClick={onClick ?? (kind === 'tick' ? () => onCheckedChange?.(true) : undefined)}
      className={pressable}
    >
      {content}
    </button>
  );
}

/* ------------------------------------------------------------------ section header */

export function SectionHeader({
  title,
  action,
  muted = false,
  className,
}: {
  title: ReactNode;
  action?: { label: string; onClick: () => void };
  muted?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex min-h-7 flex-wrap items-center justify-between gap-x-3 px-4', className)}>
      <h2 className={cn('min-w-0 break-words', muted ? cn(TYPE.eyebrow, 'text-pax-secondary') : cn(TYPE.title3, 'text-pax-primary'))}>
        {title}
      </h2>
      {action && (
        <button
          type="button"
          data-ui="section-action"
          onClick={action.onClick}
          className={cn('-my-2 inline-flex h-hit items-center rounded-control text-pax-action-text active:opacity-60', TYPE.bodyStrong, FOCUS)}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ action tile (6.8) */

export function ActionTile({
  icon,
  label,
  onClick,
  disabled = false,
  className,
}: {
  icon: ReactNode;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-ui="action-tile"
      onClick={onClick}
      disabled={disabled}
      aria-disabled={disabled || undefined}
      className={cn(
        'flex h-20 min-w-0 flex-1 flex-col items-center justify-center gap-2 rounded-14 bg-pax-card active:bg-pax-control disabled:active:scale-100 disabled:active:bg-pax-card',
        FOCUS,
        PRESS_SCALE,
        className
      )}
    >
      <span aria-hidden="true" className={cn('[&_svg]:size-6', disabled ? 'text-pax-disabled' : 'text-pax-action-text')}>
        {icon}
      </span>
      <span className={cn('max-w-full break-words px-1 text-center', TYPE.caption, disabled ? 'text-pax-disabled' : 'text-pax-secondary')}>
        {label}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ row cards (6.9–6.12) */

function RowCard({
  leading,
  title,
  sub,
  value,
  valueSub,
  trailing,
  chevron = false,
  onClick,
  label,
  roomy = false,
  selected = false,
  className,
}: {
  leading: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  valueSub?: ReactNode;
  /** Trailing control (icon button) placed before the chevron. */
  trailing?: ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  label?: string;
  roomy?: boolean;
  selected?: boolean;
  className?: string;
}) {
  const inner = (
    <>
      {leading}
      <span className="min-w-0 flex-1">
        <span className={cn('block break-words text-pax-primary', TYPE.bodyStrong)}>{title}</span>
        {sub && <span className={cn('block break-words text-pax-secondary', TYPE.footnote)}>{sub}</span>}
      </span>
      {(value || valueSub) && (
        <span className="min-w-0 max-w-1/2 shrink-0 text-right">
          {value && <span className={cn('block break-words tabular-nums text-pax-primary', TYPE.bodyStrong)}>{value}</span>}
          {valueSub && <span className={cn('block break-words tabular-nums', TYPE.footnote)}>{valueSub}</span>}
        </span>
      )}
      {selected && <Check aria-hidden="true" className="size-glyph shrink-0 text-pax-action-text" />}
    </>
  );
  const shell = cn(
    // A row (B-2): on the group fill inside a `ListGroup`, a rounded card when it stands alone.
    'flex w-full items-center gap-3 rounded-[var(--row-radius,var(--radius-card))] bg-[var(--row-fill,var(--color-surface-card))] px-4 py-2 text-left',
    '[--row-divider-inset:calc(var(--space-4)+var(--size-icon-40)+var(--space-3))]',
    roomy ? 'min-h-20' : 'min-h-row-tall',
    className
  );
  if (!onClick) {
    return (
      <div data-ui="row-card" className={shell}>
        {inner}
        {trailing}
        {chevron && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-pax-tertiary" />}
      </div>
    );
  }
  if (trailing) {
    return (
      <div data-ui="row-card" className={cn(shell, 'p-0 pr-2')}>
        <button
          type="button"
          aria-label={label}
          aria-current={selected || undefined}
          onClick={onClick}
          className={cn(
            'flex min-h-[inherit] min-w-0 flex-1 items-center gap-3 self-stretch rounded-[inherit] pl-4 text-left active:bg-pax-state-pressed',
            FOCUS_INSET
          )}
        >
          {inner}
        </button>
        {trailing}
        {chevron && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-pax-tertiary" />}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-ui="row-card"
      aria-label={label}
      aria-current={selected || undefined}
      onClick={onClick}
      className={cn(shell, 'active:bg-pax-state-pressed', FOCUS_INSET)}
    >
      {inner}
      {chevron && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-pax-tertiary" />}
    </button>
  );
}

/** Skeleton row with the card geometry (6.45). */
export function RowCardSkeleton({ logo = 40, className }: { logo?: 40 | 48; className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-ui="row-skeleton"
      className={cn(
        'flex min-h-row-tall w-full animate-pulse items-center gap-3 rounded-[var(--row-radius,var(--radius-card))] bg-[var(--row-fill,var(--color-surface-card))] px-4 py-2',
        className
      )}
    >
      <span className={cn('shrink-0 rounded-full bg-[var(--color-overlay-shimmer-strong)]', logo === 48 ? 'size-icon-48' : 'size-icon-40')} />
      <span className="flex flex-1 flex-col gap-2">
        <span className="h-3 w-24 rounded-full bg-[var(--color-overlay-shimmer-strong)]" />
        <span className="h-3 w-16 rounded-full bg-[var(--color-overlay-shimmer-strong)]" />
      </span>
      <span className="h-3 w-14 rounded-full bg-[var(--color-overlay-shimmer-strong)]" />
    </div>
  );
}

export function TokenRow({
  logo,
  name,
  amount,
  value,
  change,
  onClick,
  trailing,
  roomy,
  loading = false,
  label,
  className,
}: {
  /** Accessible name of the pressable row (name, amount, value and change in one sentence). */
  label?: string;
  logo: ReactNode;
  name: ReactNode;
  amount: ReactNode;
  value?: ReactNode;
  /** A `ChangeText`. */
  change?: ReactNode;
  onClick?: () => void;
  /** Replaces the value column (manage-list switch) or adds an icon button. */
  trailing?: ReactNode;
  roomy?: boolean;
  loading?: boolean;
  className?: string;
}) {
  if (loading) return <RowCardSkeleton className={className} />;
  return (
    <RowCard
      leading={logo}
      title={name}
      sub={amount}
      value={value}
      valueSub={change}
      trailing={trailing}
      onClick={onClick}
      label={label}
      roomy={roomy}
      className={className}
    />
  );
}

export function ActivityRow({
  icon,
  title,
  sub,
  amount,
  fiat,
  direction = 'out',
  status = 'done',
  onClick,
  className,
}: {
  /** Leading 40 disc or logo with its 16 status badge, built by the caller. */
  icon: ReactNode;
  title: ReactNode;
  sub: ReactNode;
  amount?: ReactNode;
  fiat?: ReactNode;
  direction?: 'in' | 'out';
  status?: 'done' | 'pending' | 'failed';
  onClick?: () => void;
  className?: string;
}) {
  const amountInk =
    status === 'failed' ? 'text-pax-tertiary' : direction === 'in' ? 'text-pax-success' : 'text-pax-primary';
  const subInk = status === 'pending' ? 'text-pax-warning' : status === 'failed' ? 'text-pax-danger' : undefined;
  return (
    <RowCard
      leading={icon}
      title={title}
      sub={<span className={subInk}>{sub}</span>}
      value={amount && <span className={amountInk}>{amount}</span>}
      valueSub={fiat && <span className="text-pax-secondary">{fiat}</span>}
      onClick={onClick}
      className={className}
    />
  );
}

export function AccountRow({
  avatar,
  name,
  address,
  balance,
  selected = false,
  trailing,
  onClick,
  className,
}: {
  avatar: ReactNode;
  name: ReactNode;
  address: ReactNode;
  balance?: ReactNode;
  selected?: boolean;
  trailing?: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <RowCard
      leading={avatar}
      title={name}
      sub={address}
      value={selected ? undefined : balance}
      selected={selected}
      trailing={trailing}
      onClick={onClick}
      className={className}
    />
  );
}

export function ContactRow({
  avatar,
  name,
  address,
  trailing,
  onClick,
  className,
}: {
  avatar: ReactNode;
  name: ReactNode;
  address: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <RowCard
      leading={avatar}
      title={name}
      sub={address}
      trailing={trailing}
      chevron
      onClick={onClick}
      className={className}
    />
  );
}

/* ------------------------------------------------------------------ ranking (6.13) */

export function RankMedal({ rank, className }: { rank: number; className?: string }) {
  if (rank > 3) {
    return (
      <span className={cn('inline-flex w-6 shrink-0 justify-center tabular-nums text-pax-secondary', TYPE.rowSubStrong, className)}>
        {rank}
      </span>
    );
  }
  const fill = {
    1: 'bg-pax-warning-container text-pax-warning',
    2: 'bg-pax-control text-pax-primary',
    3: 'bg-pax-action-muted text-pax-action-text',
  }[rank as 1 | 2 | 3];
  return (
    <span
      data-rank={rank}
      className={cn('inline-flex size-[22px] shrink-0 items-center justify-center rounded-full tabular-nums', TYPE.badge, fill, className)}
    >
      {rank}
    </span>
  );
}

export function RankingRow({
  rank,
  logo,
  name,
  sub,
  price,
  change,
  onClick,
  medal = false,
  label,
  className,
}: {
  rank: number;
  logo: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  price: ReactNode;
  change?: ReactNode;
  onClick?: () => void;
  /** Medal for ranks 1 to 3. */
  medal?: boolean;
  /** Accessible name of the row: "<rank>. <name>, <symbol>, price <price>, <signed change> in 24 hours". */
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-ui="ranking-row"
      aria-label={label}
      onClick={onClick}
      className={cn('flex h-16 w-full items-center gap-3 px-4 text-left active:bg-pax-card', FOCUS_INSET, className)}
    >
      {medal ? (
        <span className="inline-flex w-6 justify-center">
          <RankMedal rank={rank} />
        </span>
      ) : (
        <span className={cn('w-6 shrink-0 text-center tabular-nums text-pax-secondary', TYPE.rowSubStrong)}>{rank}</span>
      )}
      {logo}
      <span className="min-w-0 flex-1">
        <span className={cn('block break-words text-pax-primary', TYPE.bodyStrong)}>{name}</span>
        {sub && <span className={cn('block break-words text-pax-secondary', TYPE.rowSub)}>{sub}</span>}
      </span>
      <span className="shrink-0 text-right">
        <span className={cn('block whitespace-nowrap tabular-nums text-pax-primary', TYPE.bodyStrong)}>{price}</span>
        {change && <span className={cn('block', TYPE.rowSub)}>{change}</span>}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ hash row (9.8) */

export function HashRow({
  label,
  hash,
  display,
  explorerHref,
  copyLabel = 'Copy',
  explorerLabel = 'Open in explorer',
  onCopied,
  icon,
  className,
}: {
  label: string;
  /** Leading glyph (20); the hairline above the next row then starts after it. */
  icon?: ReactNode;
  hash: string;
  /** Short form (§8), formatted by the caller. */
  display: string;
  explorerHref?: string;
  copyLabel?: string;
  explorerLabel?: string;
  onCopied?: () => void;
  className?: string;
}) {
  return (
    <div
      data-ui="hash-row"
      data-value={hash}
      className={cn(
        'flex min-h-row w-full items-center gap-1 bg-[var(--row-fill,var(--color-surface-card))] pl-4 pr-1',
        icon && DIVIDER_AFTER_ICON,
        className
      )}
    >
      {icon && (
        <span aria-hidden="true" className="mr-2 inline-flex shrink-0 text-pax-secondary [&_svg]:size-glyph">
          {icon}
        </span>
      )}
      <span className={cn('min-w-0 flex-1 break-words text-pax-secondary', TYPE.body)}>{label}</span>
      <span title={hash} aria-label={hash} className={cn('shrink-0 tabular-nums text-pax-primary', TYPE.bodyStrong)}>
        {display}
      </span>
      <CopyButton value={hash} label={copyLabel} onCopied={onCopied} />
      {explorerHref && (
        <a
          href={explorerHref}
          target="_blank"
          rel="noreferrer"
          aria-label={explorerLabel}
          className={cn('-ml-2 inline-flex size-hit shrink-0 items-center justify-center rounded-full text-pax-secondary active:bg-pax-state-pressed', FOCUS)}
        >
          <ExternalLink aria-hidden="true" className="size-glyph" />
        </a>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ disclosure row card */

export function DisclosureRow({
  title,
  sub,
  amount,
  statusLabel = 'Status',
  children,
  defaultOpen = false,
  className,
}: {
  title: ReactNode;
  sub?: ReactNode;
  amount?: ReactNode;
  statusLabel?: string;
  /** Content shown inside the card when expanded. */
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return (
    <div data-ui="disclosure-row" className={cn('w-full rounded-16 bg-pax-card', className)}>
      <div className="flex min-h-[72px] items-start gap-3 px-4 pt-3">
        <span className="min-w-0 flex-1">
          <span className={cn('block break-words text-pax-primary', TYPE.bodyStrong)}>{title}</span>
          {sub && <span className={cn('block break-words text-pax-secondary', TYPE.rowSub)}>{sub}</span>}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen(!open)}
            className={cn('inline-flex h-11 items-center rounded-6 text-pax-action-text active:opacity-60', TYPE.rowSubStrong, FOCUS)}
          >
            {statusLabel}
          </button>
        </span>
        {amount && <span className={cn('shrink-0 whitespace-nowrap tabular-nums text-pax-primary', TYPE.bodyStrong)}>{amount}</span>}
      </div>
      <div id={panelId} hidden={!open} className="px-3 pb-3">
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ address well */

export function AddressWell({
  label,
  address,
  copyLabel = 'Copy address',
  onCopied,
  className,
}: {
  label: string;
  address: string;
  copyLabel?: string;
  onCopied?: () => void;
  className?: string;
}) {
  return (
    <div data-ui="address-well" className={cn('relative w-full rounded-16 bg-pax-card p-4 pr-12', className)}>
      <p className={cn('text-pax-secondary', TYPE.rowSub)}>{label}</p>
      <p className={cn('mt-1 break-all tabular-nums text-pax-primary', TYPE.body)}>{address}</p>
      <CopyButton value={address} label={copyLabel} onCopied={onCopied} className="absolute right-1 top-1" />
    </div>
  );
}

/* ------------------------------------------------------------------ collectible tile (9.11) */

export function CollectibleTile({
  image,
  name,
  collection,
  onClick,
  className,
}: {
  image?: string;
  name: string;
  collection?: string;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-ui="collectible-tile"
      onClick={onClick}
      className={cn('group flex w-full min-w-0 flex-col text-left', className)}
    >
      <span
        className={cn(
          'block aspect-square w-full overflow-hidden rounded-14 bg-pax-card group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-[var(--color-focus-ring)]',
          PRESS_SCALE,
          'group-active:scale-[var(--scale-press)]'
        )}
      >
        {image && <img src={image} alt="" className="size-full object-cover" />}
      </span>
      <span className={cn('mt-2 block break-words text-pax-primary', TYPE.rowSubStrong)}>{name}</span>
      {collection && <span className={cn('block break-words text-pax-secondary', TYPE.rowSub)}>{collection}</span>}
    </button>
  );
}
