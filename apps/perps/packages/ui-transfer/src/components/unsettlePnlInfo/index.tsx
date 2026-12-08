import { ReactNode } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  ExclamationFillIcon,
  Flex,
  modal,
  Text,
  Tooltip,
  useScreen,
} from "@paxeer-network/ui";
import { RefreshIcon } from "../../icons";

type UnsettlePnlInfoProps = {
  hasPositions: boolean;
  unsettledPnl?: number;
  onSettlePnl: () => Promise<any>;
  tooltipContent?: ReactNode;
  dialogContent?: ReactNode;
};

export const UnsettlePnlInfo = (props: UnsettlePnlInfoProps) => {
  const {
    hasPositions,
    unsettledPnl,
    onSettlePnl,
    tooltipContent,
    dialogContent,
  } = props;
  const { t } = useTranslation();
  const { isMobile } = useScreen();

  const renderUnsettledLabel = () => {
    return (
      <Flex itemAlign="center" justify="start" gap={1}>
        <ExclamationFillIcon
          size={16}
          className="oui-shrink-0 oui-text-warning-darken"
        />
        <Text className="oui-cursor-pointer oui-border-b oui-border-dashed oui-border-line-12">
          {`${t("settle.unsettled")}:`}
        </Text>
      </Flex>
    );
  };

  if (unsettledPnl === 0 && !hasPositions) {
    return <></>;
  }

  const settlePnlDialog = () => {
    modal.confirm({
      title: t("settle.settlePnl"),
      content: dialogContent,
      onOk: () => {
        return onSettlePnl();
      },
    });
  };

  return (
    <Flex
      justify="between"
      className="oui-min-h-8 oui-text-xs oui-font-normal oui-text-base-contrast-54"
    >
      <Flex itemAlign="center" justify="start" gap={1}>
        {tooltipContent ? (
          isMobile ? (
            <button
              type="button"
              className="oui-p-0"
              onClick={() => {
                modal.alert({
                  title: t("common.tips"),
                  message: tooltipContent,
                });
              }}
            >
              {renderUnsettledLabel()}
            </button>
          ) : (
            <Tooltip
              className="oui-max-w-xs oui-font-normal"
              content={tooltipContent as any}
            >
              {renderUnsettledLabel()}
            </Tooltip>
          )
        ) : (
          renderUnsettledLabel()
        )}
        <Text.numeral
          showIdentifier
          coloring
          weight="semibold"
          dp={6}
          data-testid="oui-testid-withdraw-dialog-unsettledPnl-value"
        >
          {unsettledPnl ?? "--"}
        </Text.numeral>
        <Text>USDL</Text>
      </Flex>
      <Flex itemAlign="center" gap={1} className="oui-cursor-pointer">
        <RefreshIcon className="oui-size-4 oui-text-primary" />
        <Text
          data-testid="oui-testid-withdraw-dialog-settle-text"
          size="xs"
          color="primary"
          className="oui-select-none oui-font-semibold"
          onClick={settlePnlDialog}
        >
          {t("common.settle")}
        </Text>
      </Flex>
    </Flex>
  );
};
