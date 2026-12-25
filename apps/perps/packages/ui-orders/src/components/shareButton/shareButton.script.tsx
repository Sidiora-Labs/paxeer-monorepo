import { useMemo } from "react";
import {
  useBadgeBySymbol,
  useReferralInfo,
  useLeverageBySymbol,
} from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { modal } from "@paxeer-network/ui";
import { SharePnLConfig } from "@paxeer-network/ui-share";
import { getSharePositionSide } from "./shareButton.side";

export type ShareButtonScriptReturn = ReturnType<typeof useShareButtonScript>;

export const useShareButtonScript = (props: {
  order: any;
  sharePnLConfig?: SharePnLConfig;
  modalId: string;
  iconSize?: number;
}) => {
  const { sharePnLConfig, order, iconSize } = props;
  const { t } = useTranslation();
  const { getFirstRefCode } = useReferralInfo();
  const { brokerNameRaw } = useBadgeBySymbol(order.symbol);
  const refCode = useMemo(() => {
    return getFirstRefCode()?.code;
  }, [getFirstRefCode]);
  const leverage = useLeverageBySymbol(order.symbol, order.margin_mode);

  const showModal = () => {
    modal.show(props.modalId, {
      pnl: {
        entity: {
          symbol: order.symbol,
          pnl: order.realized_pnl,
          side: t(
            getSharePositionSide(order) === "LONG"
              ? "share.pnl.share.long"
              : "share.pnl.share.short",
          ),
          openPrice: order.average_executed_price,
          openTime: order.updated_time,
          quantity: order.quantity,
        },
        refCode,
        leverage,
        ...sharePnLConfig,
        brokerName: sharePnLConfig?.brokerName ?? brokerNameRaw,
      },
    });
  };

  return {
    iconSize,
    sharePnLConfig,
    showModal,
  };
};
