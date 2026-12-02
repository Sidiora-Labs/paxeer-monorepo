'use client';

/**
 * The network fee explanation (overlay `send-fee-info`), opened from the fee line and the review's fee row:
 * a sheet on a phone, a 320 popover on the fee line on the desktop.
 */
import { useRef, type RefObject } from 'react';
import { Fuel } from 'lucide-react';
import { FactsCard, IconDisc, Sheet } from '@/components/ui';
import { Popover } from '@/components/ui/overlay';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { useFrameInfo, useShell } from '@/widgets/shell/useShell';
import { FEE_INFO_OVERLAY } from '../SendFlowProvider';
import type { FeePreview } from '../sendState';
import { fill } from '../sendEntry';

/** Opens the fee sheet; the returned close is used when the sheet is dismissed. */
export function useFeeInfo() {
  const shell = useShell();
  const close = useRef<(() => void) | null>(null);
  return {
    open() {
      close.current = shell.openOverlay(FEE_INFO_OVERLAY);
    },
    close() {
      const run = close.current;
      close.current = null;
      if (run) run();
      else if (shell.location.overlay === FEE_INFO_OVERLAY) shell.pop();
    },
  };
}

export function FeeInfoSheet({
  fee,
  onClose,
  anchor,
}: {
  fee: FeePreview | 'unavailable' | null;
  onClose: () => void;
  /** The fee line the desktop popover hangs from. */
  anchor?: RefObject<HTMLElement | null>;
}) {
  const shell = useShell();
  const frame = useFrameInfo();
  const { t, p } = useLocale();
  const open = shell.location.overlay === FEE_INFO_OVERLAY && (frame?.isTop ?? true);
  const known = fee && fee !== 'unavailable' ? fee : null;
  const facts = (
    <FactsCard
      rows={[
        {
          label: p.maximumFee,
          value: known ? fill(t.send.upTo, { amount: known.amountPax }) : t.send.unavailable,
        },
        { label: p.feeMode, value: known ? `${known.mode} · ${known.source}` : '—' },
        { label: p.nonce, value: known?.nonce ?? p.automatic },
      ]}
    />
  );
  if (shell.interface === 'desktop' && anchor) {
    return (
      <Popover
        open={open}
        onClose={onClose}
        anchor={anchor}
        width={320}
        label={t.send.feeInfoTitle}
      >
        <div data-send-fee-info="popover" className="flex flex-col gap-3 p-4">
          <p className={cn('text-pax-strong', TYPE.bodyStrong)}>{t.send.feeInfoTitle}</p>
          <p className={cn('text-pax-secondary', TYPE.footnote)}>{t.send.feeInfoBody}</p>
          {facts}
        </div>
      </Popover>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} title={t.send.feeInfoTitle}>
      <div className="flex flex-col items-center gap-4 pb-2">
        <IconDisc role="info" size={56}>
          <Fuel aria-hidden="true" />
        </IconDisc>
        <p className={cn('text-center text-pax-secondary', TYPE.callout)}>{t.send.feeInfoBody}</p>
        {facts}
      </div>
    </Sheet>
  );
}
