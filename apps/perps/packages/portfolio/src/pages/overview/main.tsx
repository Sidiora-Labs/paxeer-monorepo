import { PanelBoundary } from "./PanelBoundary";
import React, { FC } from "react";
import { Grid, useScreen } from "@paxeer-network/ui";
import { MobileOverview } from "./mobile";
import { MobileOverviewProps } from "./mobile/mobile.widget";
import { OverviewProvider } from "./provider/overviewProvider";

import { AssetWidget } from "./assets";

import { AssetsChartWidget } from "./assetChart";

import { PerformanceWidget } from "./performance";

import { HistoryDataGroupWidget } from "./historyDataGroup";

export type OverviewPageProps = MobileOverviewProps;

export const OverviewPage: FC<OverviewPageProps> = (props) => {
  const { isMobile } = useScreen();
  return (
    <OverviewProvider>
      {isMobile ? (
        <MobileOverview
          hideAffiliateCard={props.hideAffiliateCard}
          hideTraderCard={props.hideTraderCard}
        />
      ) : (
        <Grid cols={2} gap={6}>
          <React.Suspense fallback={null}>
            <PanelBoundary>
              <AssetWidget />
            </PanelBoundary>
          </React.Suspense>
          <React.Suspense fallback={null}>
            <PanelBoundary>
              <AssetsChartWidget />
            </PanelBoundary>
          </React.Suspense>
          <Grid.span colSpan={2}>
            <React.Suspense fallback={null}>
              <PanelBoundary>
                <PerformanceWidget />
              </PanelBoundary>
            </React.Suspense>
          </Grid.span>
          <Grid.span colSpan={2}>
            <React.Suspense fallback={null}>
              <PanelBoundary>
                <HistoryDataGroupWidget />
              </PanelBoundary>
            </React.Suspense>
          </Grid.span>
        </Grid>
      )}
    </OverviewProvider>
  );
};
