'use client';

import { useState, useEffect, useId } from 'react';
import { Button, ModalPanel, SheetHeader } from './primitives';
import { Chip } from './controls';
import { Notice } from './feedback';
import { STROKE_ERROR, STROKE_INPUT, TYPE } from './kit-styles';
import { cn } from '@/lib/cn';
import {
  MIN_SWAP_SLIPPAGE_BPS,
  MAX_SWAP_SLIPPAGE_BPS,
  validateSlippageBps,
} from '@/lib/txValidation';

const PRESET_BPS = [25, 50, 100, 200];

function parseCustomSlippage(value: string): number | null {
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  return Math.round(Number(value) * 100);
}

interface SlippageDrawerProps {
  open: boolean;
  onClose: () => void;
  slippageBps: number;
  onChange: (bps: number) => void;
}

export function SlippageDrawer({ open, onClose, slippageBps, onChange }: SlippageDrawerProps) {
  const [customRaw, setCustomRaw] = useState<string | null>(null);
  const inputId = useId();
  const errorId = `${inputId}-description`;

  // Sync custom field when drawer opens with a non-preset value
  useEffect(() => {
    if (open && !PRESET_BPS.includes(slippageBps)) {
      setCustomRaw((slippageBps / 100).toFixed(2).replace(/\.?0+$/, ''));
    } else if (open) {
      setCustomRaw(null);
    }
  }, [open, slippageBps]);

  const isCustom = !PRESET_BPS.includes(slippageBps);
  const customBps = customRaw === null ? slippageBps : parseCustomSlippage(customRaw);
  const inputError =
    customBps === null
      ? 'Enter a percentage with up to two decimal places.'
      : !Number.isInteger(customBps) ||
          customBps < MIN_SWAP_SLIPPAGE_BPS ||
          customBps > MAX_SWAP_SLIPPAGE_BPS
        ? `Slippage must be between ${MIN_SWAP_SLIPPAGE_BPS / 100}% and ${MAX_SWAP_SLIPPAGE_BPS / 100}%.`
        : null;

  const handleCustomChange = (value: string) => {
    setCustomRaw(value);
    const bps = parseCustomSlippage(value);
    if (bps !== null && bps >= MIN_SWAP_SLIPPAGE_BPS && bps <= MAX_SWAP_SLIPPAGE_BPS) {
      validateSlippageBps(bps);
      onChange(bps);
    }
  };

  const handlePreset = (bps: number) => {
    validateSlippageBps(bps);
    onChange(bps);
    setCustomRaw(null);
  };

  const riskLevel = slippageBps < 50 ? 'low' : slippageBps > 300 ? 'high' : 'normal';

  if (!open) return null;
  return (
    <ModalPanel
      onDismiss={onClose}
      dismissOnBackdrop
      data-kit-panel="sheet"
      aria-label="Swap Settings"
      className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto flex max-h-sheet w-full max-w-column flex-col overflow-hidden rounded-t-sheet bg-pax-raised-sheet p-0 text-pax-primary outline-none"
    >
      <div className="relative shrink-0 pt-4">
        <span
          aria-hidden="true"
          className="absolute left-1/2 top-grabber-offset h-grabber-h w-grabber-w -translate-x-1/2 rounded-full bg-pax-container-highest"
        />
        <SheetHeader title="Swap Settings" close={{ label: 'Close swap settings', onClose }} />
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-2">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={cn(TYPE.subhead, 'text-pax-secondary')}>Slippage tolerance</p>
            <span className={cn(TYPE.bodyStrong, 'tabular-nums text-pax-primary')}>
              {slippageBps / 100}%
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {PRESET_BPS.map((bps) => (
              <Chip
                key={bps}
                selected={slippageBps === bps && !isCustom}
                onClick={() => handlePreset(bps)}
              >
                {bps / 100}%
              </Chip>
            ))}
          </div>
          <div>
            <label htmlFor={inputId} className={cn('mb-2 block text-pax-secondary', TYPE.subhead)}>
              Custom slippage percentage
            </label>
            <input
              id={inputId}
              type="text"
              inputMode="decimal"
              value={customRaw ?? ''}
              onChange={(event) => handleCustomChange(event.target.value)}
              aria-invalid={inputError !== null}
              aria-describedby={inputError ? errorId : undefined}
              placeholder="Custom %"
              className={cn(
                'h-field w-full min-w-0 rounded-control bg-pax-raised-control px-4 text-pax-primary outline-none placeholder:text-pax-tertiary',
                TYPE.body,
                inputError ? STROKE_ERROR : STROKE_INPUT,
                'focus:shadow-[inset_0_0_0_1.5px_var(--color-text-primary)]'
              )}
            />
            {inputError && (
              <p id={errorId} role="alert" className={cn('mt-2 text-pax-danger', TYPE.footnote)}>
                {inputError}
              </p>
            )}
          </div>
          {riskLevel === 'high' && (
            <Notice tone="warning">
              High slippage ({slippageBps / 100}%) may result in unfavorable swap rates or
              front-running.
            </Notice>
          )}
          {riskLevel === 'low' && (
            <Notice tone="warning">
              Very low slippage may cause your transaction to fail if the price moves slightly.
            </Notice>
          )}
        </div>
      </div>
      <div
        data-sheet-footer=""
        className="shrink-0 px-4 pb-[max(var(--space-4),var(--safe-area-bottom))] pt-2"
      >
        <Button size="block" onClick={onClose} disabled={inputError !== null}>
          Done
        </Button>
      </div>
    </ModalPanel>
  );
}
