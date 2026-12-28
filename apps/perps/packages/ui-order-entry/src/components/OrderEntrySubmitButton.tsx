import { useRegionBlock } from "@paxeer-network/paxeer-backend/region";
import {
  useMarketPause,
  canReduceAtLimit,
} from "@paxeer-network/paxeer-backend/marketPause";
import { OrderSide } from "@paxeer-network/types";
import { cn, ThrottledButton } from "@paxeer-network/ui";
import type { OrderEntrySubmitSectionProps } from "./orderEntry.injectabled";

export function OrderEntrySubmitButton(props: OrderEntrySubmitSectionProps) {
  const { regionBlocked, regionReason } = useRegionBlock(
    props.reduceOnly ? "reduce" : "open",
  );
  const pause = useMarketPause(props.assetInfo.symbol);
  const blocked =
    !!pause &&
    !canReduceAtLimit(
      props.assetInfo.orderType,
      props.reduceOnly,
      props.side,
      props.currentPosition,
    );
  return (
    <ThrottledButton
      fullWidth
      size={"lg"}
      color={"buy"}
      id={"order-entry-submit-button"}
      data-type={OrderSide.BUY}
      className={cn(
        "oui-orderEntry-submit-btn",
        regionBlocked && "!oui-whitespace-normal oui-leading-tight",
        props.side === OrderSide.BUY
          ? "paxeer-network-order-entry-submit-button-buy"
          : "paxeer-network-order-entry-submit-button-sell oui-bg-trade-loss oui-text-trade-loss-contrast hover:oui-bg-danger/80 active:oui-bg-danger/70",
      )}
      onClick={props.onSubmit}
      loading={props.isMutating}
      disabled={!props.canTrade || blocked || regionBlocked}
    >
      {regionBlocked ? regionReason : props.buttonLabel}
    </ThrottledButton>
  );
}
