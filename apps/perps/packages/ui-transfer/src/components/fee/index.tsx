import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { modal, Text } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { UseDepositFeeReturn } from "../depositForm/hooks/useDepositFee";

type FeeProps = Partial<UseDepositFeeReturn> & {
  nativeSymbol?: string;
};

export const Fee: FC<FeeProps> = (props) => {
  const { dstGasFee, feeQty, feeAmount, dp, nativeSymbol } = props;
  const { t } = useTranslation();

  const onShowFee = () => {
    modal.alert({
      title: t("transfer.deposit.estGasFee"),
      message: (
        <Text intensity={54} size="xs">
          {t("transfer.deposit.estGasFee.tooltip")}
        </Text>
      ),
    });
  };

  const showFeeQty = props.showFeeQty || (!!dstGasFee && dstGasFee !== "0");

  return (
    <Text
      size="xs"
      intensity={54}
      className="oui-inline-block oui-cursor-pointer oui-py-2 oui-underline oui-decoration-dashed oui-decoration-line-16 oui-underline-offset-4"
      onClick={onShowFee}
    >
      {`${t("transfer.deposit.estGasFee")} ≈ `}
      {feeAmount !== undefined && (
        <Text size="xs" intensity={80} weight="semibold">
          $
          <Text.numeral dp={2} padding={false} rm={Decimal.ROUND_UP}>
            {feeAmount!}
          </Text.numeral>{" "}
        </Text>
      )}
      {showFeeQty && (
        <span>
          (
          <Text intensity={54}>
            <Text.numeral dp={dp} padding={false} rm={Decimal.ROUND_UP}>
              {feeQty!}
            </Text.numeral>
            {nativeSymbol}
          </Text>
          )
        </span>
      )}
    </Text>
  );
};
