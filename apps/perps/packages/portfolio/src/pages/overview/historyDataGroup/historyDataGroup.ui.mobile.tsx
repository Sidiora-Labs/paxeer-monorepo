import React from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { AssetHistorySideEnum } from "@paxeer-network/types";
import { TabPanel, Tabs } from "@paxeer-network/ui";
import { ConvertHistoryWidget } from "../../assets/convertPage/convert.widget";
import { VaultsHistoryWidget } from "../VaultsHistory/transfer.widget";
import { AssetHistoryWidget } from "../assetHistory";
import { DistributionHistoryWidget } from "../distribution";
import { FundingHistoryWidget } from "../funding";
import { TabName } from "./historyDataGroup.script";

import { TransferHistoryWidget } from "../TransferHistory";

export const HistoryDataGroupMobile: React.FC<{
  active?: TabName;
  onTabChange: (tab: string) => void;
}> = (props) => {
  const { active = "deposit", onTabChange } = props;
  const { t } = useTranslation();

  return (
    <Tabs
      value={active}
      onValueChange={onTabChange}
      variant="text"
      size="md"
      classNames={{
        tabsList: "oui-border-b oui-border-solid oui-border-line oui-px-4",
        scrollIndicator: "oui-pe-4",
        tabsContent: [
          // Filters as dropdown chips above each history list: pill 36 tall on
          // phones and 32 from 1024, control fill without a border, 14/600
          // label, 8 apart.
          "[&_.oui-data-filter-bar]:oui-gap-x-2 [&_.oui-data-filter-bar]:oui-py-2",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-h-9 xl:[&_.oui-data-filter-bar_[role=combobox]]:oui-h-control-sm",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-rounded-full",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-border-0",
          "[&_.oui-data-filter-bar_[role=combobox]]:!oui-bg-base-6",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-px-3",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-text-sm",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-font-semibold",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-text-base-contrast",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-h-9 xl:[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-h-control-sm",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-rounded-full",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-border-0",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:!oui-bg-base-6",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-px-3",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-text-sm",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-font-semibold",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-text-base-contrast",
        ].join(" "),
      }}
      showScrollIndicator
    >
      <TabPanel title={t("common.deposits")} value={"deposit"}>
        <AssetHistoryWidget side={AssetHistorySideEnum.DEPOSIT} />
      </TabPanel>
      <TabPanel title={t("common.withdrawals")} value={"withdraw"}>
        <AssetHistoryWidget side={AssetHistorySideEnum.WITHDRAW} />
      </TabPanel>
      <TabPanel title={t("common.funding")} value={"funding"}>
        <FundingHistoryWidget />
      </TabPanel>
      <TabPanel
        title={t("portfolio.overview.distribution")}
        value={"distribution"}
      >
        <DistributionHistoryWidget />
      </TabPanel>
      <TabPanel
        title={t("portfolio.overview.transferHistory")}
        value={"transfer"}
      >
        <React.Suspense fallback={null}>
          <TransferHistoryWidget />
        </React.Suspense>
      </TabPanel>
      <TabPanel
        title={t("portfolio.overview.tab.convert.history")}
        value={"convert"}
      >
        <ConvertHistoryWidget />
      </TabPanel>
      <TabPanel title={t("common.vaults")} value={"vaults"}>
        <VaultsHistoryWidget />
      </TabPanel>
    </Tabs>
  );
};
