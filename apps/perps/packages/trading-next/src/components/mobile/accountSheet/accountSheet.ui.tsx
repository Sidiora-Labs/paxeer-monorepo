import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  ArrowRightShortIcon,
  Button,
  cn,
  Flex,
  Text,
} from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { AccountSheetState } from "./accountSheet.script";
import { CopyIcon, HeadIcon, PaxeerNetworkIcon, USDCIcon } from "./icons";

export const AccountSheet: FC<AccountSheetState> = (props) => {
  const { t } = useTranslation();

  return (
    <Flex className="oui-accountSheet" direction={"column"} gap={4}>
      <AccountInfo {...props} />
      <ReferralInfo {...props} />
      <TradingRewardsInfo {...props} />
      <Flex gap={3} width={"100%"} justify={"center"}>
        {props.showGetTestUSDC && (
          <Button
            variant="outlined"
            // color="primary"
            size="lg"
            onClick={props.onGetTestUSDC}
            fullWidth
            loading={props.gettingTestUSDC}
            className="oui-accountSheet-getTestUSDC-btn oui-border-primary-light oui-text-primary-light"
          >
            {t("trading.faucet.getTestUSDC")}
          </Button>
        )}
        <Button
          variant="outlined"
          color="danger"
          size="lg"
          onClick={props.onDisconnect}
          className={props.showGetTestUSDC ? "oui-w-full" : "oui-w-1/2"}
        >
          {t("connector.disconnect")}
        </Button>
      </Flex>
    </Flex>
  );
};
export const AccountInfo: FC<AccountSheetState> = (props) => {
  return (
    <Flex width={"100%"} justify={"between"} gap={3} py={3}>
      <Flex gap={3}>
        <HeadIcon />
        <Flex
          direction={"column"}
          justify={"center"}
          itemAlign={"start"}
          className="oui-min-w-0 oui-gap-0 oui-text-base oui-font-semibold oui-text-base-contrast"
        >
          <Text.formatted rule={"address"}>{props.address}</Text.formatted>
          <Text.formatted
            size="xs"
            intensity={54}
            // @ts-ignore
            prefix={
              <div className="oui-me-1 oui-size-2 oui-shrink-0 oui-rounded-full oui-bg-success" />
            }
          >
            {props.chainName}
          </Text.formatted>
        </Flex>
      </Flex>
      <button
        className="oui-flex oui-size-9 oui-shrink-0 oui-cursor-pointer oui-items-center oui-justify-center oui-rounded-full oui-bg-base-6 oui-text-base-contrast-54 oui-transition-colors active:oui-bg-base-5"
        onClick={() => {
          props.onCopyAddress();
        }}
      >
        <CopyIcon />
      </button>
    </Flex>
  );
};

export const ReferralInfo: FC<AccountSheetState> = (props) => {
  const { t } = useTranslation();
  return (
    <Flex
      direction={"column"}
      gap={3}
      r="xl"
      px={4}
      className="oui-bg-base-7 [&>*:last-child:not(:first-child)]:oui-mb-4"
      width={"100%"}
    >
      <button
        onClick={props.onClickReferral}
        className="oui-h-row-setting oui-w-full oui-cursor-pointer oui-font-semibold oui-text-base-contrast"
      >
        <Flex justify={"between"} width={"100%"}>
          <Text size="sm">{t("affiliate.referral")}</Text>
          <ArrowRightShortIcon color="white" opacity={0.54} size={20} />
        </Flex>
      </button>
      {props.isAffiliate && (
        <Flex
          gradient="primary"
          p={4}
          r="md"
          width={"100%"}
          angle={180}
          justify={"between"}
        >
          <Flex direction={"column"} itemAlign={"start"}>
            <Text size="sm">{t("common.affiliate")}</Text>
            <Text size="xs" intensity={54}>
              ({t("affiliate.commission.30d")})
            </Text>
          </Flex>
          <Flex className="oui-gap-2">
            <USDCIcon />
            <Text.numeral
              dp={2}
              padding={false}
              rm={Decimal.ROUND_DOWN}
              rule="price"
              size="base"
              weight="semibold"
            >
              {props.affiliateCommission30D ?? "--"}
            </Text.numeral>
          </Flex>
        </Flex>
      )}
      {props.isTrader && (
        <Flex
          gradient="success"
          p={4}
          r="md"
          width={"100%"}
          angle={180}
          justify={"between"}
        >
          <Flex direction={"column"} itemAlign={"start"}>
            <Text size="sm">{t("affiliate.trader")}</Text>
            <Text size="xs" intensity={54}>
              ({t("affiliate.commission.30d")})
            </Text>
          </Flex>
          <Flex className="oui-gap-2">
            <USDCIcon />
            <Text.numeral
              dp={2}
              padding={false}
              rm={Decimal.ROUND_DOWN}
              rule="price"
              size="base"
              weight="semibold"
            >
              {props.traderCommission30D ?? "--"}
            </Text.numeral>
          </Flex>
        </Flex>
      )}
    </Flex>
  );
};

export const TradingRewardsInfo: FC<AccountSheetState> = (props) => {
  const { t } = useTranslation();

  return (
    <Flex
      direction={"column"}
      gap={3}
      r="xl"
      px={4}
      pb={4}
      className="oui-bg-base-7"
      width={"100%"}
    >
      <button
        onClick={props.onClickTradingRewards}
        className="oui-h-row-setting oui-w-full oui-cursor-pointer"
      >
        <Flex justify={"between"} width={"100%"}>
          <Flex
            gap={1}
            className="oui-text-sm oui-font-semibold oui-text-base-contrast"
          >
            <Text>{t("common.tradingRewards")}</Text>
            <Text intensity={54}>
              (
              <Text>{`${(
                t("tradingRewards.epoch") as string
              )?.toLowerCase()} `}</Text>
              <Text intensity={98}>{props.curEpochId}</Text> )
            </Text>
          </Flex>
          <ArrowRightShortIcon color="white" opacity={0.54} size={20} />
        </Flex>
      </button>
      <Flex
        p={4}
        r="md"
        width={"100%"}
        angle={180}
        justify={"between"}
        className="oui-bg-gradient-to-t oui-from-[rgb(var(--oui-gradient-secondary-end))] oui-to-[rgb(var(--oui-gradient-secondary-start))]"
      >
        <Text size="xs" intensity={80}>
          {t("tradingRewards.myEstRewards")}
        </Text>

        <Flex className="oui-gap-2">
          <PaxeerNetworkIcon />
          <Text.numeral
            dp={2}
            padding={false}
            rm={Decimal.ROUND_DOWN}
            rule="price"
            size="base"
            weight="semibold"
          >
            {props.estRewards}
          </Text.numeral>
        </Flex>
      </Flex>
    </Flex>
  );
};
