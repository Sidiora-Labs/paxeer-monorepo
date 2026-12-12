'use client';

import { useId, useState, type MouseEvent } from 'react';
import { Check, Copy, Lock, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { surfaceToken } from '@/core/app-foundation/surface-token';
import { DisclosureRow, Skeleton } from '@/ui/primitives';
import { shortAddress } from '@/utils/format';
import { useReadOpticalRegistryGetOpticalMetadata } from '@/core/network/contracts';

export const STANDARD_OPTICAL = 'standard';

interface OpticalMetadata {
  name: string;
  description: string;
  riskLevel: number;
  auditor: string;
}

export function opticalMetadata(data: unknown): OpticalMetadata | null {
  if (!data || typeof data !== 'object') return null;
  const value = data as Record<string, unknown>;
  if (typeof value.name !== 'string' || typeof value.description !== 'string') return null;
  const riskLevel = typeof value.riskLevel === 'number' ? value.riskLevel : typeof value.riskLevel === 'bigint' ? Number(value.riskLevel) : Number.NaN;
  return { name: value.name, description: value.description, riskLevel, auditor: typeof value.auditor === 'string' ? value.auditor : '' };
}

/** `message` is for diagnostics only; raw RPC text is never rendered. */
export type OpticalRegistryState = { state: 'loading' } | { state: 'ready' } | { state: 'error'; message: string };

export interface OpticalPresetPickerProps {
  value: string;
  onChange: (value: string) => void;
  registered: readonly string[];
  registry: OpticalRegistryState;
  /** Real admission reason for a non-standard preset; null means selectable. */
  reasonFor: (presetId: string) => string | null;
  disabled?: boolean;
  className?: string;
  /** A label the form shows above the picker; the picker then shows none of its own. */
  labelledBy?: string;
}

const cardClass = (selected: boolean, blocked: boolean, nested = false) => cn(
  'flex w-full flex-wrap items-start gap-3 rounded-md p-3 text-left transition-colors duration-fast',
  selected ? 'bg-accent-soft' : nested ? 'bg-surface-3' : 'bg-surface-2',
  !selected && !blocked && 'hover:bg-surface-hover',
  blocked && 'cursor-not-allowed',
);

const IDENTIFIER = /\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+\b/g;

/** Reads a contract identifier such as `AntiSnipeOptical` as "Anti-snipe". */
export function readableOpticalName(name: string): string {
  const trimmed = name.trim();
  if (!/^[A-Za-z0-9]+$/.test(trimmed) || !/[a-z][A-Z]/.test(trimmed)) return trimmed;
  const words = trimmed.replace(/Optical$/, '').split(/(?=[A-Z])/).filter(Boolean).map(word => word.toLowerCase());
  if (words.length === 0) return trimmed;
  const joined = words[0] === 'anti' && words.length > 1 ? [`anti-${words[1]}`, ...words.slice(2)] : words;
  const text = joined.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The registry's description with contract identifiers read as words, ending in a full stop. */
export function readableOpticalDescription(meta: OpticalMetadata): string {
  const parts: string[] = [];
  const description = meta.description.trim().replace(IDENTIFIER, (word, offset: number) => {
    const readable = readableOpticalName(word);
    return offset === 0 ? readable : readable.toLowerCase();
  });
  if (description) parts.push(/[.!?]$/.test(description) ? description : `${description}.`);
  if (Number.isFinite(meta.riskLevel)) parts.push(`Risk level ${meta.riskLevel}.`);
  if (meta.auditor.trim()) parts.push(`Audited by ${meta.auditor.trim()}.`);
  return parts.join(' ');
}

/** Copies the full address of a preset; the card itself shows the short form once. */
function CopyAddressButton({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  async function copy(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), surfaceToken('--sl-duration-feedback'));
    } catch {
      setCopied(false);
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? 'Address copied' : `Copy address ${shortAddress(address)}`}
      // Keeps the address block's line on phones; the hit area gives it the 44 px touch target.
      data-keeps-size
      className={cn('sl-hit-area inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-text-faint transition-colors hover:bg-surface-hover hover:text-text', copied && 'text-accent')}
    >
      {copied ? <Check aria-hidden="true" className="size-icon-sm" /> : <Copy aria-hidden="true" className="size-icon-sm" />}
    </button>
  );
}

export function RegisteredOpticalCard({ address, reason, selected, disabled, onSelect }: { address: string; reason: string | null; selected: boolean; disabled: boolean; onSelect: () => void }) {
  const { data, isPending, error } = useReadOpticalRegistryGetOpticalMetadata({ optical: address as `0x${string}` });
  const meta = opticalMetadata(data);
  const loading = !meta && isPending;
  const blocked = disabled || reason !== null;
  return (
    <div data-optical-card aria-busy={loading || undefined} className={cn(cardClass(selected, blocked, true), 'flex-nowrap items-end gap-2')}>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        aria-disabled={blocked || undefined}
        tabIndex={-1}
        onClick={() => { if (!blocked) onSelect(); }}
        className={cn('flex min-w-0 flex-1 flex-wrap items-start gap-3 text-left', blocked && 'cursor-not-allowed')}
      >
        <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-pill bg-surface-2 text-text-faint">
          <Lock className="size-icon-md" />
        </span>
        <span className="min-w-0 flex-1 basis-40">
          {loading ? (
            <span className="flex flex-col gap-1.5 pt-0.5">
              <span className="sr-only">Loading rule details</span>
              <Skeleton variant="text" className="w-28" />
              <Skeleton variant="text" className="h-3 w-full" />
            </span>
          ) : (
            <>
              <span className="block text-sm font-bold text-text-disabled">{meta ? readableOpticalName(meta.name) : 'Custom rules'}</span>
              {meta ? (
                <span className="block text-xs text-text-faint">{readableOpticalDescription(meta)}</span>
              ) : error ? (
                <span className="block text-xs text-text-faint">Details can&apos;t load right now</span>
              ) : null}
            </>
          )}
          {reason ? <span role="note" className="mt-1 block text-xs text-text-faint">Coming soon</span> : null}
          <span title={address} className="mt-1 block break-all font-mono text-xs text-text-faint">{shortAddress(address)}</span>
        </span>
      </button>
      <CopyAddressButton address={address} />
    </div>
  );
}

export function OpticalPresetPicker({ value, onChange, registered, registry, reasonFor, disabled = false, className, labelledBy }: OpticalPresetPickerProps) {
  const id = useId();
  const standardSelected = value === STANDARD_OPTICAL;
  const [userOpen, setUserOpen] = useState(false);
  // A selected non-standard preset is never hidden behind a closed disclosure.
  const registeredOpen = userOpen || !standardSelected;
  const reasons = new Map(registered.map(address => [address, reasonFor(address)] as const));
  const lockedCount = [...reasons.values()].filter(reason => reason !== null).length;
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {labelledBy ? null : <p id={`${id}-label`} className="text-sm font-bold text-text">Trading rules</p>}
      <div role="radiogroup" aria-labelledby={labelledBy ?? `${id}-label`} aria-describedby={`${id}-note`} className="flex flex-col gap-2">
        <button
          type="button"
          role="radio"
          aria-checked={standardSelected}
          tabIndex={0}
          disabled={disabled}
          onClick={() => onChange(STANDARD_OPTICAL)}
          className={cardClass(standardSelected, disabled)}
        >
          <span aria-hidden="true" className={cn('flex size-8 shrink-0 items-center justify-center rounded-pill', standardSelected ? 'bg-accent-soft-strong text-accent' : 'bg-surface-3 text-text-muted')}>
            <ShieldCheck className="size-icon-md" />
          </span>
          <span className="min-w-0 flex-1 basis-40">
            <span className={cn('block text-sm font-bold', disabled ? 'text-text-disabled' : 'text-text')}>Standard</span>
            <span className={cn('block text-xs', disabled ? 'text-text-disabled' : 'text-text-muted')}>No taxes, cooldowns, wallet limits or anti-snipe rules.</span>
          </span>
        </button>
        {registered.length > 0 ? (
          <DisclosureRow
            id={`${id}-registered`}
            label="Custom rules"
            icon={Lock}
            open={registeredOpen}
            onToggle={next => setUserOpen(next)}
            trailing={(
              <span className="inline-flex flex-wrap items-center justify-end gap-2 text-xs font-semibold text-text-faint">
                <span>{registered.length === 1 ? '1 preset' : `${registered.length} presets`}</span>
                {lockedCount > 0 ? (
                  <span className="inline-flex min-h-badge-height-sm items-center rounded-pill bg-surface-3 px-2 text-2xs">
                    {lockedCount === registered.length ? 'Coming soon' : `${lockedCount} coming soon`}
                  </span>
                ) : null}
              </span>
            )}
          >
            <div className="flex flex-col gap-2">
              {registered.map(address => (
                <RegisteredOpticalCard
                  key={address}
                  address={address}
                  reason={reasons.get(address) ?? null}
                  selected={value === address}
                  disabled={disabled}
                  onSelect={() => onChange(address)}
                />
              ))}
            </div>
          </DisclosureRow>
        ) : null}
      </div>
      <p id={`${id}-note`} role="status" className="text-xs text-text-faint">
        {registry.state === 'loading'
          ? <><span className="sr-only">Loading trading rules</span><Skeleton variant="text" className="h-3 w-48" /></>
          : registry.state === 'error'
            ? "Custom rules can't load right now, so only Standard is available. This can't be changed after the coin is created."
            : registered.length === 0
              ? "Only Standard is available for now. This can't be changed after the coin is created."
              : lockedCount === registered.length
                ? "Only Standard is available for now. This can't be changed after the coin is created."
                : "This can't be changed after the coin is created."}
      </p>
    </div>
  );
}
