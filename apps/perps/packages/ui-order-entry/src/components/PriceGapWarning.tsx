import { useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Text } from "@paxeer-network/ui";
import type { PriceGap } from "../hooks/usePriceGap";

export function PriceGapWarning({ gap }: { gap: PriceGap }) {
  const { t } = useTranslation();
  const message = t(
    gap.above ? "orderEntry.priceGap.above" : "orderEntry.priceGap.below",
    { percent: gap.percent },
  );
  const [announcement] = useState(message);
  return (
    <div className="oui-min-w-0 oui-break-words">
      <span role="alert" className="oui-sr-only">
        {announcement}
      </span>
      <Text size="xs" color="warning" aria-hidden="true">
        {message}
      </Text>
    </div>
  );
}
