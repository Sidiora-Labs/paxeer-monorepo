import { FC } from "react";
import { RefferalAPI as API } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import type { RouterAdapter } from "@paxeer-network/types";
import {
  Flex,
  Text,
  AffiliateIcon,
  ChevronRightIcon,
  cn,
} from "@paxeer-network/ui";
import { commifyOptional } from "@paxeer-network/utils";

const isNumber = (val: unknown): val is number => {
  return typeof val === "number" && !Number.isNaN(val);
};

type AffiliateCardMobileProps = {
  referralInfo?: API.ReferralInfo;
  routerAdapter?: RouterAdapter;
};

export const AffiliateCardMobile: FC<AffiliateCardMobileProps> = (props) => {
  const { t } = useTranslation();
  const { referralInfo, routerAdapter } = props;
  const rebate = referralInfo?.referrer_info?.["30d_referrer_rebate"];
  return (
    <Flex className="oui-portfolio-affiliate-card oui-relative oui-h-28 oui-w-full oui-flex-col oui-items-start oui-rounded-xl oui-border oui-border-solid oui-border-line oui-bg-base-9 oui-p-4">
      <Flex className="oui-w-full oui-flex-row oui-justify-between oui-items-center">
        <Flex className="oui-flex-col oui-items-start">
          <Text className="oui-text-base oui-font-semibold oui-text-base-contrast">
            {t("affiliate.asAffiliate.affilates")}
          </Text>
          <Text className="oui-text-xs oui-font-normal oui-text-base-contrast-54">
            {t("affiliate.commission")}
          </Text>
        </Flex>
        <AffiliateIcon />
      </Flex>
      <Flex className="oui-mt-auto oui-w-full oui-flex-row oui-items-center oui-gap-1">
        <img
          src="/assets/static/symbol_logo/USDC.png"
          alt="USDL"
          className="oui-size-5"
        />
        <Text
          className={cn(
            "oui-text-xs oui-font-semibold",
            isNumber(rebate) && rebate !== 0
              ? "oui-text-base-contrast"
              : "oui-text-base-contrast-36",
          )}
        >
          {commifyOptional(rebate, { fix: 2, fallback: "--" })}
        </Text>
        <Text className="oui-text-xs oui-font-semibold oui-text-base-contrast-36">
          (30D)
        </Text>
        <ChevronRightIcon
          size={20}
          color="inherit"
          className="oui-ms-auto oui-cursor-pointer oui-text-base-contrast-54"
          onClick={() => {
            routerAdapter?.onRouteChange({
              href: "/rewards/affiliate?tab=affiliate",
              name: t("tradingRewards.rewards"),
            });
          }}
        />
      </Flex>
    </Flex>
  );
};
