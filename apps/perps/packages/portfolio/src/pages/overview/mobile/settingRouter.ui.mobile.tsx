import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { RouterAdapter } from "@paxeer-network/types";
import {
  Flex,
  Text,
  SettingFillIcon,
  ChevronRightIcon,
} from "@paxeer-network/ui";
import { PortfolioLeftSidebarPath } from "../../../layout";

type Props = {
  routerAdapter?: RouterAdapter;
};

export const SettingRouterMobile: FC<Props> = (props) => {
  const { t } = useTranslation();
  return (
    <Flex
      direction={"row"}
      width={"100%"}
      className="oui-mb-4 oui-min-h-14 oui-cursor-pointer oui-items-center oui-gap-3 oui-text-base-contrast-80 oui-border-y oui-border-solid oui-border-line oui-py-4"
      onClick={() =>
        props?.routerAdapter?.onRouteChange({
          href: PortfolioLeftSidebarPath.Setting,
          name: t("portfolio.setting"),
        })
      }
    >
      <SettingFillIcon size={20} opacity={1} color="inherit" />
      <Text className="oui-text-base oui-font-semibold oui-text-base-contrast">
        {t("portfolio.setting")}
      </Text>
      <ChevronRightIcon
        className="oui-ms-auto oui-text-base-contrast-36"
        size={20}
        opacity={1}
        color="inherit"
      />
    </Flex>
  );
};
