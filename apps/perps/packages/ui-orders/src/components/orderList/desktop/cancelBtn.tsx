import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { FC, useEffect, useState } from "react";
import { API } from "@paxeer-network/types";
import { Text, ThrottledButton, toast } from "@paxeer-network/ui";
import { useOrderListContext } from "../orderListContext";
import { useTranslation } from "@paxeer-network/i18n";

export const CancelButton: FC<{
  order: API.Order;
}> = (props) => {
  const { order } = props;
  const { t } = useTranslation();

  const { onCancelOrder } = useOrderListContext();
  const [isLoading, setIsLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const [walletRequested, setWalletRequested] = useState(false);
  useEffect(() => {
    if (!isLoading) {
      setSlow(false);
      setWalletRequested(false);
      return;
    }
    const onWalletRequested = () => setWalletRequested(true);
    window.addEventListener(
      "paxeer-network:wallet-requested",
      onWalletRequested,
    );
    const timer = setTimeout(() => setSlow(true), 4_000);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(
        "paxeer-network:wallet-requested",
        onWalletRequested,
      );
    };
  }, [isLoading]);

  return (
    <div>
      <ThrottledButton
        size="xs"
        variant={"text"}
        color={"primary"}
        onClick={(event) => {
          if (!onCancelOrder) return;
          event.preventDefault();
          event.stopPropagation();
          setIsLoading(true);
          onCancelOrder(order)
            .then(
              (res: any) => res,
              (error: any) => {
                toast.error(errorMessageForDisplay(error));
              },
            )
            .finally(() => {
              setIsLoading(false);
            });
        }}
        loading={isLoading}
      >
        {t("common.cancel")}
      </ThrottledButton>
      {isLoading && !walletRequested && (
        <Text className="oui-text-xs oui-text-base-contrast-54">
          {t(slow ? "orderEntry.networkSlow" : "orderEntry.networkWaiting")}
        </Text>
      )}
    </div>
  );
};
