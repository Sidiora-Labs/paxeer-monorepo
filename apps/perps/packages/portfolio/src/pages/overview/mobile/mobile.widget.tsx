import { PanelBoundary } from "../PanelBoundary";
import { FC } from "react";
import { ENVType, useGetEnv } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { useAppContext } from "@paxeer-network/react-app";
import { Flex } from "@paxeer-network/ui";
import { DepositStatusWidget } from "@paxeer-network/ui-transfer";
import { useLayoutContext } from "../../../layout/context";
import { useAssetScript } from "../assets";
import { PortfolioChartsMobileWidget } from "../portfolioChartsMobile";
import { AccountStatusMobile } from "./accountStatus.ui.mobile";
import { AffiliateCardMobile } from "./affiliateCard.ui.mobile";
import { PortfolioHandleMobile } from "./portfolioHandle.ui.mobile";
import { PortfolioValueMobile } from "./portfolioVaule.ui.mobile";
import { SettingRouterMobile } from "./settingRouter.ui.mobile";
import { TraderCardMobile } from "./traderCard.ui.mobile";
// import { TradingRewardsCardMobile } from "./tradingRewardsCard.ui.mobile";
import { useRewardsDataScript } from "./useRewardsData.script";

export type MobileOverviewProps = {
  /** show affiliate card, mobile only */
  hideAffiliateCard?: boolean;
  /** show trader card, mobile only */
  hideTraderCard?: boolean;
};

export const MobileOverview: FC<MobileOverviewProps> = (props) => {
  const { hideAffiliateCard, hideTraderCard } = props;
  const {
    canTrade,
    onWithdraw,
    onDeposit,
    portfolioValue,
    unrealPnL,
    unrealROI,
    visible,
    toggleVisible,
    onTransfer,
    isMainAccount,
    hasSubAccount,
  } = useAssetScript();
  const { t } = useTranslation();
  const rewardsData = useRewardsDataScript();
  const layoutContext = useLayoutContext();
  const { onRouteChange } = useAppContext();
  const env = useGetEnv();

  const goToClaim = () => {
    const url = `https://${
      env !== ENVType.prod ? `${env}-` : ""
    }app.paxeer-network.network/tradingRewards`;
    window.open(url, "_blank");
  };

  const navigateToPortfolioHistory =
    typeof onRouteChange === "function"
      ? () => {
          onRouteChange({
            href: "/portfolio/history",
            name: t("trading.history"),
          });
        }
      : undefined;

  // console.log('rewards data', rewardsData, layoutContext, props);

  return (
    <>
      <div className="oui-px-4 oui-pb-2 oui-pt-1">
        <PanelBoundary>
          <AccountStatusMobile />
        </PanelBoundary>
      </div>
      <Flex
        direction={"column"}
        width={"100%"}
        height={"100%"}
        className="oui-gap-6 oui-px-4 [&>div:first-child]:oui-contents"
      >
        <Flex direction="column" width="100%" gapY={4}>
          <PanelBoundary>
            <PortfolioValueMobile
              toggleVisible={toggleVisible}
              portfolioValue={portfolioValue}
              unrealPnL={unrealPnL}
              unrealROI={unrealROI}
              visible={visible}
              canTrade={canTrade}
              routerAdapter={layoutContext?.routerAdapter}
            />
          </PanelBoundary>
          <PanelBoundary>
            <DepositStatusWidget onClick={navigateToPortfolioHistory} />
          </PanelBoundary>
          <PanelBoundary>
            <PortfolioChartsMobileWidget />
          </PanelBoundary>
        </Flex>
        <PanelBoundary>
          <PortfolioHandleMobile
            disabled={!canTrade}
            onWithdraw={onWithdraw}
            onDeposit={onDeposit}
            onTransfer={onTransfer}
            isMainAccount={isMainAccount}
            routerAdapter={layoutContext?.routerAdapter}
            hasSubAccount={hasSubAccount}
          />
        </PanelBoundary>
        {(!hideAffiliateCard || !hideTraderCard) && (
          <Flex
            direction={"row"}
            width={"100%"}
            height={"100%"}
            className="oui-gap-3"
          >
            <Flex direction="row" className="oui-flex-1 oui-gap-3">
              {!hideAffiliateCard && (
                <PanelBoundary>
                  <AffiliateCardMobile
                    referralInfo={rewardsData.referralInfo}
                    routerAdapter={layoutContext?.routerAdapter}
                  />
                </PanelBoundary>
              )}
              {!hideTraderCard && (
                <PanelBoundary>
                  <TraderCardMobile
                    referralInfo={rewardsData.referralInfo}
                    routerAdapter={layoutContext?.routerAdapter}
                  />
                </PanelBoundary>
              )}
            </Flex>
            {/* Disable trading rewards card for now. Set to row */}
            {/* <Flex direction="column" className="oui-flex-1">
            <TradingRewardsCardMobile {...rewardsData} goToClaim={goToClaim} />
          </Flex> */}
          </Flex>
        )}
        <PanelBoundary>
          <SettingRouterMobile routerAdapter={layoutContext?.routerAdapter} />
        </PanelBoundary>
      </Flex>
    </>
  );
};
