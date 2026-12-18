'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { KeyRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FormField } from '@/ui/primitives';
import { InfoTip } from './info-tip';
import type { CreationDraftV2 } from './creation-storage';
import { OpticalPresetPicker, type OpticalRegistryState } from './optical-preset-picker';
import { ChoiceLabel, PairOptions, RewardsChoice, RewardsPassInfo } from './create-choices';
import { SocialLinksDisclosure } from './social-links-disclosure';
import { StrategyPicker, feeStrategyLabel } from './strategy-picker';
import { OptionRow } from '@/ui/primitives';

/** Name and ticker limits are UTF-8 bytes; the description limit is characters (code points). */
export const NAME_MAX_BYTES = 50;
export const SYMBOL_MAX_BYTES = 10;
export const DESCRIPTION_MAX_CHARS = 4096;
export const FIRST_BUY_MAX_USDL = 1_000_000_000;

const encoder = new TextEncoder();
export const byteLength = (value: string) => encoder.encode(value).length;

/** Tickers hold letters A to Z and digits 0 to 9 only, in capitals; anything else is left out as it is typed. */
export function normaliseTicker(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

const AMOUNT_FORMAT = 'Enter the amount in digits, like 25 or 2.5';
const AMOUNT_DECIMALS = 'Use up to 6 decimal places';
const AMOUNT_MAXIMUM = `Keep the first buy to ${FIRST_BUY_MAX_USDL.toLocaleString('en-US')} USDL or less`;

/** The first problem with a typed first-buy amount, checked in order: number format, decimal places, maximum. */
export function firstBuyAmountProblem(value: string): string | null {
  if (!value) return null;
  if (!/^[0-9]+(?:\.[0-9]*)?$/.test(value)) return AMOUNT_FORMAT;
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > 6) return AMOUNT_DECIMALS;
  const wholeValue = BigInt(whole);
  const max = BigInt(FIRST_BUY_MAX_USDL);
  if (wholeValue > max || (wholeValue === max && /[1-9]/.test(fraction))) return AMOUNT_MAXIMUM;
  return null;
}

export const TICKER_ACCEPTS = 'Tickers use letters A\u2013Z and digits 0\u20139 only';

const fieldCopy: Record<string, string> = {
  name: `Name must be 1 to ${NAME_MAX_BYTES} bytes`,
  symbol: `Ticker must be 1 to ${SYMBOL_MAX_BYTES} letters or digits (A\u2013Z, 0\u20139)`,
  description: `Keep the description to ${DESCRIPTION_MAX_CHARS.toLocaleString('en-US')} characters or fewer`,
  socialLinks: 'Add up to 5 links, each starting with https://',
};

/** `value` lets one validation code say which of its rules the typed text broke. */
export function fieldMessage(field: string, code: string | undefined, value?: string): string | null {
  if (!code) return null;
  if (code === 'unsafe_text' && (field === 'name' || field === 'symbol')) return `${field === 'name' ? 'Name' : 'Ticker'} must not contain control or text direction characters`;
  if (code === 'invalid_text' && typeof value === 'string' && (field === 'name' || field === 'symbol')) {
    const label = field === 'name' ? 'Name' : 'Ticker';
    if (!value) return field === 'name' ? 'Add a coin name' : 'Add a ticker';
    if (!value.trim()) return `${label} can\u2019t be only spaces`;
    if (field === 'name' && byteLength(value) > NAME_MAX_BYTES) return `Name is ${byteLength(value)} bytes, the limit is ${NAME_MAX_BYTES} bytes (emoji and accented letters take 2 to 4 bytes each)`;
  }
  return code.includes(' ') ? code : fieldCopy[field] ?? code;
}

export interface CreateFormFieldsProps {
  draft: CreationDraftV2;
  errors: Record<string, string>;
  locked: boolean;
  onEdit: <K extends keyof CreationDraftV2>(key: K, value: CreationDraftV2[K]) => void;
  onSocialChange?: (links: string[], accepted: string[]) => void;
  registeredOpticals: readonly string[];
  registry: OpticalRegistryState;
  opticalReason: (presetId: string) => string | null;
  /** The image row, shown first in the coin details card. */
  media?: ReactNode;
}

/** Counts appear after typing to keep the empty fields quiet. */
export function InlineCounter({ id, count, max, unit }: { id: string; count: number; max: number; unit?: string }) {
  if (count === 0) return null;
  const tone = count >= max ? 'text-danger' : count >= max * 0.9 ? 'text-warning' : 'text-text-faint';
  return (
    <span id={id} dir="ltr" data-numeric aria-live={count >= max * 0.9 ? 'polite' : 'off'} className={cn('whitespace-nowrap text-xs font-semibold tabular-nums', tone)}>
      {count}/{max}{unit ? ` ${unit}` : null}
    </span>
  );
}

export function CreateFormFields({ draft, errors, locked, onEdit, onSocialChange, registeredOpticals, registry, opticalReason, media }: CreateFormFieldsProps) {
  const descriptionCount = [...draft.description].length;
  const [tickerLeftOut, setTickerLeftOut] = useState(false);
  // A ticker restored from an older draft is put in the same form as a typed one.
  useEffect(() => {
    if (!locked && draft.symbol !== normaliseTicker(draft.symbol)) onEdit('symbol', normaliseTicker(draft.symbol));
  }, [draft.symbol, locked, onEdit]);
  return (
    <>
      <section aria-labelledby="create-details-title" className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 id="create-details-title" className="text-base font-semibold text-text">Coin details</h2>
          <p className="text-sm text-text-muted">Choose carefully, the name and ticker can&apos;t be changed once the coin is created</p>
        </div>
        <div data-create-card data-create-form-card className="flex flex-col gap-4 rounded-sm bg-surface-1 p-4">
          {media}
          <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
            <FormField
              id="create-name"
              label="Coin name"
              className="gap-2"
              error={fieldMessage('name', errors.name, draft.name)}
              trailing={<InlineCounter id="create-name-count" count={byteLength(draft.name)} max={NAME_MAX_BYTES} unit="bytes" />}
              inputProps={{
                value: draft.name, disabled: locked, maxLength: NAME_MAX_BYTES, autoComplete: 'off', placeholder: 'Name your coin',
                onChange: event => onEdit('name', event.target.value.trimStart()),
                onBlur: event => { const trimmed = event.target.value.trim(); if (trimmed !== draft.name) onEdit('name', trimmed); },
              }}
            />
            <FormField
              id="create-symbol"
              label="Ticker"
              className="gap-2"
              // After a left-out character the field says what it accepts, even while it is empty, until the next accepted keystroke.
              error={tickerLeftOut && errors.symbol === 'invalid_text' ? TICKER_ACCEPTS : fieldMessage('symbol', errors.symbol, draft.symbol)}
              helper={tickerLeftOut ? TICKER_ACCEPTS : undefined}
              trailing={<InlineCounter id="create-symbol-count" count={byteLength(draft.symbol)} max={SYMBOL_MAX_BYTES} />}
              inputProps={{
                value: draft.symbol, dir: 'ltr', disabled: locked, maxLength: SYMBOL_MAX_BYTES, autoComplete: 'off', spellCheck: false, placeholder: 'Add a coin ticker (e.g. PAXE)',
                onChange: event => {
                  const typed = event.target.value;
                  const ticker = normaliseTicker(typed);
                  setTickerLeftOut(ticker.length !== typed.length);
                  onEdit('symbol', ticker);
                },
              }}
            />
          </div>
          <FormField
            id="create-description"
            label="Description"
            optional
            multiline
            className="gap-2"
            error={fieldMessage('description', errors.description, draft.description)}
            trailing={<InlineCounter id="create-description-count" count={descriptionCount} max={DESCRIPTION_MAX_CHARS} />}
            textareaProps={{ value: draft.description, disabled: locked, rows: 4, placeholder: 'Write a short description', onChange: event => onEdit('description', event.target.value) }}
          />
          <SocialLinksDisclosure
            links={draft.socialLinks}
            onChange={onSocialChange ?? (links => onEdit('socialLinks', links))}
            disabled={locked}
            error={fieldMessage('socialLinks', errors.socialLinks)}
          />
        </div>
      </section>
      <section aria-labelledby="create-settings-title" className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 id="create-settings-title" className="text-base font-semibold text-text">Coin settings</h2>
          <p className="text-sm text-text-muted">How your coin trades and where its trading fees go</p>
        </div>
        <div data-create-card className="flex flex-col gap-4 rounded-sm bg-surface-1 p-4">
          <PairOptions id="create-pair" />
          <RewardsChoice id="create-rewards" value={draft.feeStrategy} onChange={value => onEdit('feeStrategy', value)} disabled={locked} error={errors.feeStrategy} />
          <RewardsPassInfo detail={FEE_RIGHTS_DETAIL} />
          <div className="flex min-w-0 flex-col gap-2">
            <ChoiceLabel id="create-rules-label">Trading rules</ChoiceLabel>
            {errors.opticalSelection ? <p role="alert" className="text-xs text-danger">{errors.opticalSelection}</p> : null}
            <OpticalPresetPicker
              labelledBy="create-rules-label"
              value={draft.opticalSelection}
              onChange={value => onEdit('opticalSelection', value)}
              registered={registeredOpticals}
              registry={registry}
              reasonFor={opticalReason}
              disabled={locked}
            />
          </div>
        </div>
      </section>
    </>
  );
}

export const FEE_RIGHTS_DETAIL = 'When you create a coin, you get a creator rewards pass (an NFT) in your wallet. Whoever holds it can claim the coin\'s trading fees, change where they go, or pass it on to someone else.';

/** Explains the rewards pass without adding another panel. */
export function FeeRightsNote() {
  return (
    <div className="flex flex-wrap items-start gap-3">
      <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-pill bg-surface-3 text-text-muted">
        <KeyRound className="size-icon-md" />
      </span>
      <div className="min-w-0 flex-1 basis-40">
        <p className="flex flex-wrap items-center gap-1 text-sm font-semibold text-text">
          Creator rewards
          <InfoTip label="About creator rewards" content={FEE_RIGHTS_DETAIL} />
        </p>
        <p className="text-xs text-text-muted">A transferable pass is sent to your wallet.</p>
      </div>
    </div>
  );
}

export function CreatorRewardsOptions({ id, value, onChange, disabled, error }: {
  id: string;
  value: CreationDraftV2['feeStrategy'];
  onChange: (value: CreationDraftV2['feeStrategy']) => void;
  disabled?: boolean;
  error?: string;
}) {
  return (
    <OptionRow id={id} label="Creator rewards" choice={feeStrategyLabel(value)} error={error}>
      <FeeRightsNote />
      <StrategyPicker value={value} onChange={onChange} disabled={disabled} />
    </OptionRow>
  );
}
