import React from "react";
import { useAccount } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { AccountStatusEnum } from "@paxeer-network/types";
import { Flex } from "@paxeer-network/ui";

interface WarningMessageProps {
  crossChainTrans: boolean;
  checkIsBridgeless: boolean;
  qtyGreaterThanMaxAmount: boolean;
  message?: string;
}

export const WithdrawWarningMessage: React.FC<WarningMessageProps> = (
  props,
) => {
  const { crossChainTrans, qtyGreaterThanMaxAmount } = props;
  const { t } = useTranslation();
  const { state } = useAccount();

  const renderContent = () => {
    if (state.status === AccountStatusEnum.NotConnected) {
      return null;
    }
    if (crossChainTrans) {
      return t("transfer.withdraw.crossChain.process");
    }
    if (qtyGreaterThanMaxAmount) {
      return t("transfer.insufficientBalance");
    }

    return props.message;
  };

  const content = renderContent();

  if (!content) {
    return null;
  }

  return (
    <Flex
      my={4}
      className="oui-flex oui-items-start oui-gap-2 oui-rounded oui-bg-warning-darken/10 oui-px-3 oui-py-2 oui-text-start oui-text-xs oui-font-normal oui-text-warning-darken before:oui-flex before:oui-size-4 before:oui-shrink-0 before:oui-items-center before:oui-justify-center before:oui-rounded-full before:oui-bg-warning-darken before:oui-text-3xs before:oui-font-semibold before:oui-text-warning-contrast before:oui-content-['!']"
    >
      {content}
    </Flex>
  );
};
