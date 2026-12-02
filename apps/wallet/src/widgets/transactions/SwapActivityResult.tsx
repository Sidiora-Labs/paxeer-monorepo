'use client';

import { useEffect, useRef, useState } from 'react';
import { useShell } from '@/widgets/shell/useShell';
import { Button, Dialog, Notice } from '@/components/ui';
import { Dialog as DesktopDialog } from '@/components/ui/overlay';
import { useLocale } from '@/providers/LocaleProvider';
import { useInterface } from '@/theme/interface';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { SwapLegList } from '@/widgets/swap/SwapLegList';
import { useSwapExecution } from '@/widgets/swap/useSwapExecution';
import { swapProgress, type SwapIntent } from '@/widgets/swap/swapJournal';
import { formatTokenAmount } from '@/widgets/swap/swapFormat';

export function SwapActivityResult({ intent, onClose }: { intent: SwapIntent; onClose(): void }) {
  const execution = useSwapExecution();
  const shell = useShell();
  const [starting, setStarting] = useState(false);
  const hold = shell.hold;
  const release = useRef<(() => void) | null>(null);
  useEffect(() => {
    release.current = hold('activity-swap-result');
    return () => {
      release.current?.();
      release.current = null;
    };
  }, [hold]);
  useEffect(() => {
    if (starting && !execution.intent && !execution.executing) {
      release.current?.();
      onClose();
      if (swapProgress(intent) !== 'confirmed') shell.switchTab('swap');
    }
  }, [starting, execution.intent, execution.executing, onClose, shell, intent]);
  const { t } = useLocale();
  const desktop = useInterface() === 'desktop';
  const online = useOnlineStatus();
  const current = execution.intent?.id === intent.id ? execution.intent : intent;
  const progress = swapProgress(current);
  const failed = progress === 'failed' || progress === 'reverted';
  const pending = progress === 'pending' || progress === 'partial';
  const title = `${t.activity.swap} · ${failed ? t.activity.failed : pending ? t.activity.pending : t.activity.confirmed}`;
  const content = (
    <div className="flex flex-col gap-4">
      <p className="text-body text-pax-primary">
        {formatTokenAmount(current.quote.amountIn, current.quote.tokenIn.decimals)}{' '}
        {current.quote.tokenIn.symbol}
        {' → '}
        {current.quote.tokenOut.symbol}
      </p>
      <SwapLegList intent={current} />
      {execution.execError && <Notice tone="warning">{t.activity.checkConnection}</Notice>}
      <Button
        variant="secondary"
        size="block"
        disabled={!online || execution.executing || !execution.intent}
        loading={execution.executing}
        busyLabel={t.swap.swapping}
        onClick={() => void execution.recover()}
      >
        {online ? t.swap.checkStatus : t.activity.offline}
      </Button>
      {!pending && (
        <Button
          variant="primary"
          size="block"
          disabled={execution.executing || !execution.intent}
          onClick={() => {
            setStarting(true);
            execution.reset();
          }}
        >
          {failed ? t.swap.startNew : t.common.done}
        </Button>
      )}
    </div>
  );
  return desktop ? (
    <DesktopDialog open title={title} onClose={onClose}>
      {content}
    </DesktopDialog>
  ) : (
    <Dialog open title={title} variant="sheet" onClose={onClose}>
      {content}
    </Dialog>
  );
}
