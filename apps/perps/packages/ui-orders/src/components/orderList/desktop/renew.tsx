import { FC } from "react";
import { useMutation } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { OrderEntity } from "@paxeer-network/types";
import { formatSymbol } from "@paxeer-network/utils";
import { Button, modal, Text, toast } from "@paxeer-network/ui";
import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { formatUnits } from "viem";
import type { NativeOrderReview } from "@paxeer-network/paxeer-backend/nativeTrading";
import { useRef } from "react";
import { getRenewOrderToast } from "./renewFeedback";

export const Renew: FC<{ record: any }> = (props) => {
  const { record } = props;
  const [doCreateOrder, { isMutating }] = useMutation<any, any>("/v1/order");
  const submitInFlight = useRef(false);

  const { t } = useTranslation();

  const onSubmit = async () => {
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    const data: OrderEntity = {
      symbol: record.symbol,
      order_type: record.type,
      order_price: record.price,
      order_quantity: record.quantity,
      order_amount: record.amount,
      side: record.side,
    };

    if (Number(record.visible_quantity) < Number(record.quantity)) {
      data.visible_quantity = 0;
    }

    if (typeof record.reduce_only === "boolean") {
      data.reduce_only = record.reduce_only;
    }

    if (record.order_tag) {
      data.order_tag = record.order_tag;
    }

    if (record.client_order_id) {
      data.client_order_id = record.client_order_id;
    }

    try {
      const result = await doCreateOrder(data, undefined, {
        nativeOptions: {
          beforeWalletFunding: async (funding: NativeOrderReview) => {
            const walletAmount =
              funding.source === "split"
                ? funding.depositAmount
                : funding.source === "wallet"
                  ? funding.requiredAmount
                  : 0n;
            try {
              await modal.confirm({
                title: t("orders.history.renew.confirm.title"),
                content: (
                  <Text size="sm">
                    {t("orders.history.renew.confirm.description", {
                      side: t(
                        String(record.side).toUpperCase() === "BUY"
                          ? "common.buy"
                          : "common.sell",
                      ),
                      quantity: record.quantity,
                      market: formatSymbol(record.symbol ?? "", "base"),
                      price: record.price,
                      leverage: formatUnits(funding.leverage ?? 0n, 18),
                      collateral: formatUnits(
                        funding.collateralAmount ?? 0n,
                        6,
                      ),
                      wallet:
                        walletAmount > 0n
                          ? t("orders.history.renew.confirm.wallet", {
                              amount: formatUnits(walletAmount, 6),
                            })
                          : t("orders.history.renew.confirm.margin"),
                    })}
                  </Text>
                ),
              });
              return true;
            } catch {
              return false;
            }
          },
        },
      });
      if (result?.data?.cancelled) return;
      const feedback = getRenewOrderToast(result, {
        type: record.type,
        quantity: record.quantity,
      });
      if ("error" in feedback) {
        toast.error(feedback.error);
        return;
      }
      toast.success(
        t(feedback.key, {
          side: t(
            String(record.side).toUpperCase() === "BUY"
              ? "common.buy"
              : "common.sell",
          ),
          quantity: feedback.quantity,
          filledQuantity: feedback.filledQuantity,
          market: formatSymbol(record.symbol ?? "", "base"),
        }),
      );
    } catch (error) {
      toast.error(errorMessageForDisplay(error));
    } finally {
      submitInFlight.current = false;
    }
  };

  return (
    <Button
      size={"xs"}
      variant={"text"}
      color={"primary"}
      loading={isMutating}
      disabled={isMutating}
      onClick={(event) => {
        if (isMutating || submitInFlight.current) return;
        event.preventDefault();
        event.stopPropagation();
        onSubmit();
      }}
    >
      {t("orders.history.renew")}
    </Button>
  );
};
