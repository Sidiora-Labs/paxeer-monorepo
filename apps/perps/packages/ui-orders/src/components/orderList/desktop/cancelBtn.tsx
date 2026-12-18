import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { FC, useState } from "react";
import { API } from "@paxeer-network/types";
import { ThrottledButton, toast } from "@paxeer-network/ui";
import { useOrderListContext } from "../orderListContext";
import { useTranslation } from "@paxeer-network/i18n";

export const CancelButton: FC<{
  order: API.Order;
}> = (props) => {
  const { order } = props;
  const { t } = useTranslation();

  const { onCancelOrder } = useOrderListContext();
  const [isLoading, setIsLoading] = useState(false);

  return (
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
  );
};
