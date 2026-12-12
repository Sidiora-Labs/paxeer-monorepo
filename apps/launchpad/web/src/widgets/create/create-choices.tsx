'use client';

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, Coins, KeyRound, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ShortAddress } from '@/ui/primitives';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import { safeExternalDestination } from '@/core/app-foundation/navigation';
import { InfoTip } from './info-tip';
import { STRATEGY_MUTABILITY_NOTE, feeStrategies } from './strategy-picker';
import type { FeeStrategy } from './use-create-prefill';
import { PRODUCT_NAME } from '@/core/brand';

/** A 13 px label above a choice the creator makes. */
export function ChoiceLabel({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} className="text-sm font-semibold text-text">{children}</p>;
}

/** One option of a choice, shown as a card: an icon and a word; the chosen one carries an accent tint. */
export function OptionCard({ checked, icon: Icon, label, title, disabled = false, tabIndex, onSelect, onKeyDown, buttonRef }: {
  checked: boolean;
  icon: LucideIcon;
  label: string;
  title?: string;
  disabled?: boolean;
  tabIndex?: number;
  onSelect: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  buttonRef?: (element: HTMLButtonElement | null) => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="radio"
      data-create-option
      aria-checked={checked}
      tabIndex={tabIndex ?? (checked ? 0 : -1)}
      disabled={disabled}
      title={title}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={cn(
        'inline-flex min-h-12 min-w-0 items-center gap-2 rounded-sm px-4 text-left text-sm font-semibold transition-colors duration-fast',
        checked ? 'bg-accent-soft text-text' : 'bg-surface-2 text-text-muted hover:bg-surface-hover hover:text-text',
        disabled && 'cursor-not-allowed text-text-disabled hover:bg-surface-2 hover:text-text-disabled',
      )}
    >
      <Icon aria-hidden="true" className={cn('size-icon-lg shrink-0', checked && !disabled ? 'text-accent' : 'text-text-muted')} />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}

export const PAIR_NOTE = `Every coin on ${PRODUCT_NAME} trades against USDL, so there is nothing to pick here.`;

/** The pairs the form offers, as option cards; today there is one, shown chosen. */
export function PairOptions({ id }: { id: string }) {
  const usdl = CORE_DEPLOYMENT.usdl;
  const explorer = safeExternalDestination(`https://paxscan.paxeer.app/address/${usdl}`);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ChoiceLabel id={`${id}-label`}>Pair</ChoiceLabel>
      <div role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={`${id}-note`} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <OptionCard checked icon={Coins} label="USDL" onSelect={() => {}} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p id={`${id}-note`} className="text-sm text-text-muted">{PAIR_NOTE}</p>
        <ShortAddress address={usdl} explorerHref={explorer} />
      </div>
    </div>
  );
}

/**
 * Creator rewards as a two-way choice (Creator, Holders), with the further options behind one quiet
 * row under it. A chosen further option stays visible while the row is closed.
 */
export function RewardsChoice({ id, value, onChange, disabled = false, error }: {
  id: string;
  value: FeeStrategy;
  onChange: (value: FeeStrategy) => void;
  disabled?: boolean;
  error?: string;
}) {
  const primary = feeStrategies.filter(strategy => strategy.primary);
  const further = feeStrategies.filter(strategy => !strategy.primary);
  const [more, setMore] = useState(() => further.some(strategy => strategy.value === value));
  const shownFurther = further.filter(strategy => more || strategy.value === value);
  const primaryRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const furtherRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = feeStrategies.find(strategy => strategy.value === value);

  function keys(event: KeyboardEvent<HTMLButtonElement>, list: typeof feeStrategies, refs: typeof primaryRefs, index: number) {
    if (disabled || list.length === 0) return;
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const target = delta ? (index + delta + list.length) % list.length : event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1 : -1;
    if (target < 0) return;
    event.preventDefault();
    onChange(list[target].value);
    refs.current[target]?.focus();
  }

  const primaryChecked = primary.some(strategy => strategy.value === value);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ChoiceLabel id={`${id}-label`}>Creator rewards</ChoiceLabel>
      <div
        role="radiogroup"
        data-create-two-way
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-note`}
        className="grid min-h-12 grid-cols-2 gap-1 rounded-sm bg-surface-1 p-1"
      >
        {primary.map((strategy, index) => {
          const checked = strategy.value === value;
          const Icon = strategy.icon;
          return (
            <button
              key={strategy.value}
              ref={element => { primaryRefs.current[index] = element; }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked || (!primaryChecked && index === 0) ? 0 : -1}
              disabled={disabled}
              title={strategy.summary}
              onClick={() => onChange(strategy.value)}
              onKeyDown={event => keys(event, primary, primaryRefs, index)}
              className={cn(
                'inline-flex min-h-control-height-md items-center justify-center gap-2 rounded-xs px-3 text-sm font-semibold transition-colors duration-fast',
                checked ? 'bg-surface-3 text-text' : 'text-text-muted hover:bg-surface-hover hover:text-text',
                disabled && 'cursor-not-allowed text-text-disabled hover:bg-transparent hover:text-text-disabled',
              )}
            >
              <Icon aria-hidden="true" className={cn('size-icon-md shrink-0', checked && !disabled ? 'text-accent' : undefined)} />
              {strategy.label}
            </button>
          );
        })}
      </div>
      <p id={`${id}-note`} className="text-sm text-text-muted">
        {selected ? `${selected.summary} ` : null}
        <span className="text-text-faint">{STRATEGY_MUTABILITY_NOTE}</span>
      </p>
      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
      <button
        id={`${id}-more`}
        type="button"
        aria-expanded={more}
        aria-controls={`${id}-more-options`}
        disabled={disabled}
        onClick={() => setMore(open => !open)}
        className="inline-flex min-h-control-height-sm w-fit items-center gap-1 rounded-xs px-2 text-sm font-semibold text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text disabled:cursor-not-allowed disabled:text-text-disabled"
      >
        More options
        <ChevronDown aria-hidden="true" className={cn('size-icon-md shrink-0 transition-transform duration-fast', more && 'rotate-180')} />
      </button>
      {shownFurther.length > 0 ? (
        <div id={`${id}-more-options`} role="radiogroup" aria-label="More creator reward options" aria-describedby={`${id}-note`} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {shownFurther.map((strategy, index) => (
            <OptionCard
              key={strategy.value}
              buttonRef={element => { furtherRefs.current[index] = element; }}
              checked={strategy.value === value}
              tabIndex={strategy.value === value || (primaryChecked && index === 0) ? 0 : -1}
              icon={strategy.icon}
              label={strategy.label}
              title={strategy.summary}
              disabled={disabled}
              onSelect={() => onChange(strategy.value)}
              onKeyDown={event => keys(event, shownFurther, furtherRefs, index)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export const REWARDS_PASS_LINE = 'Earn trading fees from your coin. You can change where they go from the coin page later.';

/** Information, not a choice: a card of its own with a round icon, a bold line and a muted line. */
export function InfoCard({ icon: Icon, title, children, tip }: { icon: LucideIcon; title: string; children: ReactNode; tip?: ReactNode }) {
  return (
    <div data-create-info className="flex min-w-0 items-center gap-3 rounded-sm bg-surface-2 p-3">
      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-pill bg-surface-3 text-text-muted">
        <Icon className="size-icon-lg" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1 text-sm font-semibold text-text">{title}{tip}</p>
        <p className="text-sm text-text-muted">{children}</p>
      </div>
    </div>
  );
}

export function RewardsPassInfo({ detail }: { detail: string }) {
  return (
    <InfoCard icon={KeyRound} title="Creator rewards pass" tip={<InfoTip label="About creator rewards" content={detail} />}>
      {REWARDS_PASS_LINE}
    </InfoCard>
  );
}
