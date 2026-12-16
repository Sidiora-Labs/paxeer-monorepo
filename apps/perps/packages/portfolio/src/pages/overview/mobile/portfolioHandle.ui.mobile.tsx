import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { RouterAdapter } from "@paxeer-network/types";
import {
  Flex,
  Text,
  ArrowDownSquareFillIcon,
  ArrowUpSquareFillIcon,
  CalendarMinusIcon,
  ArrowLeftRightIcon,
} from "@paxeer-network/ui";
import { PortfolioLeftSidebarPath } from "../../../layout";

type Props = {
  disabled: boolean;
  onWithdraw?: () => void;
  onDeposit?: () => void;
  onTransfer?: () => void;
  isMainAccount?: boolean;
  routerAdapter?: RouterAdapter;
  hasSubAccount?: boolean;
};

export const PortfolioHandleMobile: FC<Props> = (props) => {
  const { t } = useTranslation();

  const onGotoHistory = () => {
    props.routerAdapter?.onRouteChange({
      href: PortfolioLeftSidebarPath.History,
      name: t("trading.history"),
    });
  };

  return (
    <Flex
      direction={"row"}
      width={"100%"}
      className="-oui-order-1 oui-gap-2 oui-bg-transparent"
    >
      {props.isMainAccount && (
        <Flex
          direction="row"
          gapX={1}
          itemAlign={"center"}
          justify={"center"}
          className="oui-relative oui-min-w-0 oui-flex-1 oui-cursor-pointer oui-rounded-full oui-border oui-border-solid oui-px-2 oui-py-2 oui-transition-colors oui-border-transparent oui-bg-primary-darken oui-text-primary-contrast active:oui-bg-primary-darken/80"
          onClick={props?.onDeposit}
        >
          <div className="oui-flex oui-size-5 oui-flex-none oui-items-center oui-justify-center">
            <ArrowDownSquareFillIcon size={16} color="inherit" opacity={1} />
          </div>
          <Text className="oui-truncate oui-text-sm oui-font-semibold oui-text-inherit">
            {t("common.deposit")}
          </Text>
        </Flex>
      )}
      {props.hasSubAccount && (
        <Flex
          direction="row"
          gapX={1}
          itemAlign={"center"}
          justify={"center"}
          className="oui-relative oui-min-w-0 oui-flex-1 oui-cursor-pointer oui-rounded-full oui-border oui-border-solid oui-px-2 oui-py-2 oui-transition-colors oui-border-line-12 oui-bg-base-6 oui-text-base-contrast active:oui-bg-base-5"
          onClick={props?.onTransfer}
        >
          <div className="oui-flex oui-size-5 oui-flex-none oui-items-center oui-justify-center">
            <ArrowLeftRightIcon size={16} color="inherit" opacity={1} />
          </div>
          <Text className="oui-truncate oui-text-sm oui-font-semibold oui-text-inherit">
            {t("common.transfer")}
          </Text>
        </Flex>
      )}
      {props.isMainAccount && (
        <Flex
          direction="row"
          gapX={1}
          itemAlign={"center"}
          justify={"center"}
          className="oui-relative oui-min-w-0 oui-flex-1 oui-cursor-pointer oui-rounded-full oui-border oui-border-solid oui-px-2 oui-py-2 oui-transition-colors oui-border-line-12 oui-bg-base-6 oui-text-base-contrast active:oui-bg-base-5"
          onClick={props?.onWithdraw}
        >
          <div className="oui-flex oui-size-5 oui-flex-none oui-items-center oui-justify-center">
            <ArrowUpSquareFillIcon size={16} color="inherit" opacity={1} />
          </div>
          <Text className="oui-truncate oui-text-sm oui-font-semibold oui-text-inherit">
            {t("common.withdraw")}
          </Text>
        </Flex>
      )}
      <Flex
        direction="row"
        gapX={1}
        itemAlign={"center"}
        justify={"center"}
        className="oui-relative oui-min-w-0 oui-flex-1 oui-cursor-pointer oui-rounded-full oui-border oui-border-solid oui-px-2 oui-py-2 oui-transition-colors oui-border-line-12 oui-bg-base-6 oui-text-base-contrast active:oui-bg-base-5"
      >
        <div
          className="oui-flex oui-size-5 oui-flex-none oui-items-center oui-justify-center after:oui-absolute after:oui-inset-0 after:oui-rounded-full after:oui-content-['']"
          onClick={onGotoHistory}
        >
          <CalendarMinusIcon
            size={16}
            color="inherit"
            opacity={1}
            viewBox="0 0 28 28"
            className="oui-size-4"
          />
        </div>
        <Text className="oui-truncate oui-text-sm oui-font-semibold oui-text-inherit">
          {t("trading.history")}
        </Text>
      </Flex>
    </Flex>
  );
};
