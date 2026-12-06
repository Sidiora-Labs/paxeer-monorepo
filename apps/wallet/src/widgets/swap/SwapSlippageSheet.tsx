'use client';

/**
 * Slippage (bottom sheet on the phone, 320 popover on the settings gear on the desktop; overlay "slippage"): presets 0.25 / 0.5 / 1 / 2 % and a custom field in the fifth slot.
 * A value that is not a preset (the default 1.50 % among them) shows in the custom field with no preset selected.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button, Notice, Sheet } from '@/components/ui';
import { Popover } from '@/components/ui/overlay';
import { useInterface } from '@/theme/interface';
import { FOCUS, STROKE_ERROR, STROKE_FOCUS, TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { getSlippageMessages } from '@/lib/locale/slippage-messages';
import { fill } from './wording';
import {
  checkSlippageInput,
  formatSlippage,
  presetLabel,
  SLIPPAGE_PRESETS_BPS,
  slippageNotice,
} from './swapButtonState';

type Choice = { kind: 'preset'; bps: number } | { kind: 'custom'; text: string };

function initialChoice(bps: number): Choice {
  return (SLIPPAGE_PRESETS_BPS as readonly number[]).includes(bps)
    ? { kind: 'preset', bps }
    : { kind: 'custom', text: formatSlippage(bps) };
}

export function SwapSlippageSheet({
  open,
  slippageBps,
  onConfirm,
  onClose,
  anchor,
}: {
  open: boolean;
  slippageBps: number;
  onConfirm: (bps: number) => void;
  onClose: () => void;
  /** The desktop settings gear the popover hangs from. */
  anchor?: RefObject<HTMLElement | null>;
}) {
  const [choice, setChoice] = useState<Choice>(() => initialChoice(slippageBps));
  const field = useRef<HTMLInputElement>(null);
  const [focusField, setFocusField] = useState(false);

  // Every opening starts from the active value; closing without Confirm discards.
  useEffect(() => {
    if (open) setChoice(initialChoice(slippageBps));
  }, [open, slippageBps]);

  useEffect(() => {
    if (!focusField) return;
    field.current?.focus();
    setFocusField(false);
  }, [focusField]);

  const check =
    choice.kind === 'preset'
      ? ({ status: 'ok', bps: choice.bps, notice: slippageNotice(choice.bps) } as const)
      : checkSlippageInput(choice.text);
  const confirmable = check.status === 'ok';
  const { t: catalog, locale } = useLocale();
  const t = catalog.swap;
  const slippage = getSlippageMessages(locale);
  const desktop = useInterface() === 'desktop' && !!anchor;

  // Kit gap: SegmentedControl has no slot that turns into a field, so the five slots (44) are drawn here on its shape.
  const body = (
    <>
      {desktop && <h2 className={cn('mb-2 text-pax-light', TYPE.bodyStrong)}>{t.slippageTitle}</h2>}
      <p className={cn('text-pax-subtle', TYPE.callout)}>{t.slippageLead}</p>
      <div
        role="radiogroup"
        aria-label={t.slippage}
        className="mt-4 grid h-segment grid-cols-5 gap-0.5 rounded-12 bg-pax-container p-0.5"
      >
        {SLIPPAGE_PRESETS_BPS.map((bps) => {
          const selected = choice.kind === 'preset' && choice.bps === bps;
          return (
            <button
              key={bps}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setChoice({ kind: 'preset', bps })}
              className={cn(
                'relative flex min-w-0 items-center justify-center rounded-10 transition-colors duration-normal',
                TYPE.rowSubStrong,
                selected ? 'bg-pax-control text-pax-light' : 'text-pax-subtle',
                FOCUS
              )}
            >
              {presetLabel(bps)}
            </button>
          );
        })}
        {choice.kind === 'custom' ? (
          <label
            className={cn(
              'relative flex min-w-0 items-center rounded-10 bg-pax-control px-1',
              check.status === 'invalid' ? STROKE_ERROR : STROKE_FOCUS
            )}
          >
            <input
              ref={field}
              id="pax-swap-slippage-custom"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              aria-label={t.customSlippage}
              aria-invalid={check.status === 'invalid' || undefined}
              aria-describedby={check.status === 'invalid' ? 'pax-swap-slippage-error' : undefined}
              placeholder="0.00"
              value={choice.text}
              onChange={(event) => {
                const next = event.target.value.replace(',', '.');
                if (/^\d*\.?\d*$/.test(next)) setChoice({ kind: 'custom', text: next });
              }}
              className={cn(
                'w-full min-w-0 bg-transparent pr-5 text-right tabular-nums text-pax-light outline-none placeholder:text-pax-mid',
                TYPE.rowSubStrong
              )}
            />
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute right-2 text-pax-subtle',
                TYPE.rowSubStrong
              )}
            >
              %
            </span>
          </label>
        ) : (
          <button
            type="button"
            role="radio"
            aria-checked={false}
            onClick={() => {
              setChoice({ kind: 'custom', text: '' });
              setFocusField(true);
            }}
            className={cn(
              'relative flex min-w-0 items-center justify-center rounded-10 text-pax-subtle',
              TYPE.rowSubStrong,
              FOCUS
            )}
          >
            {t.custom}
          </button>
        )}
      </div>
      <div className="mt-4 min-h-0">
        {check.status === 'invalid' ? (
          <p
            id="pax-swap-slippage-error"
            role="alert"
            className={cn('flex items-center gap-1.5 text-pax-error', TYPE.footnote)}
          >
            <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
            {slippage.range}
          </p>
        ) : check.status === 'ok' && check.notice === 'low' ? (
          <Notice tone="warning">{t.slippageLow}</Notice>
        ) : check.status === 'ok' && check.notice === 'high' ? (
          <Notice tone="warning">{t.slippageHigh}</Notice>
        ) : check.status === 'ok' && check.notice === 'very-high' ? (
          <Notice tone="error">
            {fill(slippage.veryHigh, { percent: formatSlippage(check.bps) })}
          </Notice>
        ) : null}
      </div>
      <Button
        size="block"
        className="mt-6"
        disabled={!confirmable}
        onClick={() => {
          if (check.status !== 'ok') return;
          if (check.bps !== slippageBps) onConfirm(check.bps);
          onClose();
        }}
      >
        {catalog.common.confirm}
      </Button>
    </>
  );
  if (desktop && anchor)
    return (
      <Popover
        open={open}
        onClose={onClose}
        anchor={anchor}
        width={320}
        align="end"
        label={t.slippageTitle}
      >
        <div className="p-2">{body}</div>
      </Popover>
    );
  return (
    <Sheet open={open} onClose={onClose} title={t.slippageTitle} closeLabel={t.closeSettings}>
      {body}
    </Sheet>
  );
}
