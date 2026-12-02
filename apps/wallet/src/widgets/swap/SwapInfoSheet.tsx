'use client';

/** Quote explanation (dialog, overlay "explain"): one quote term in plain words. */
import { Button, Dialog } from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import type { InfoTopic } from './swapSession';

/** Catalogue keys of each topic's title and text. */
export const SWAP_INFO_KEYS = {
  impact: ['priceImpact', 'infoImpact'],
  fee: ['fee', 'infoFee'],
  slippage: ['slippage', 'infoSlippage'],
  minimum: ['minimumReceived', 'infoMinimum'],
} as const satisfies Record<InfoTopic, readonly [string, string]>;

export function SwapInfoSheet({
  open,
  topic,
  onClose,
}: {
  open: boolean;
  topic: InfoTopic;
  onClose: () => void;
}) {
  const { t: catalog } = useLocale();
  const [titleKey, textKey] = SWAP_INFO_KEYS[topic];
  // The explanation is a centred dialog (300) with one acknowledging button.
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={catalog.swap[titleKey]}
      description={catalog.swap[textKey]}
    >
      <Button size="block" onClick={onClose}>
        {catalog.swap.gotIt}
      </Button>
    </Dialog>
  );
}
