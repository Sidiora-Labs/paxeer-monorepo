import { useMemo, useState } from "react";
import React from "react";
import { useAccount } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Flex,
  Text,
  Divider,
  Box,
  Tabs,
  TabPanel,
  DataFilter,
  formatAddress,
  Tooltip,
  InfoCircleIcon,
} from "@paxeer-network/ui";
import {
  LiquidationWidget,
  PositionHistoryWidget,
  PositionsProps,
  CombinePositionsWidget,
  PositionsWidget,
} from "@paxeer-network/ui-positions";
import type { SelectOption } from "@paxeer-network/ui/src/select/withOptions";
import { AccountType } from "../assets/assetsPage/assets.ui.desktop";

const EMPTY_SUB_ACCOUNTS: NonNullable<
  ReturnType<typeof useAccount>["state"]["subAccounts"]
> = [];

enum TabsType {
  positions = "Positions",
  positionHistory = "Position history",
  liquidation = "Liquidation",
}

export const PositionsPage: React.FC<PositionsProps> = (props) => {
  const [tab, setTab] = useState(TabsType.positions);
  const { t } = useTranslation();
  const { state, isMainAccount } = useAccount();

  const subAccounts = state.subAccounts ?? EMPTY_SUB_ACCOUNTS;

  const [selectedAccount, setAccount] = React.useState<string>(AccountType.ALL);

  const onAccountFilter = React.useCallback(
    (filter: { name: string; value: string }) => {
      const { name, value } = filter;
      if (name === "account") {
        setAccount(value);
      }
    },
    [],
  );

  const ALL_ACCOUNTS: SelectOption = {
    label: t("common.allAccount"),
    value: AccountType.ALL,
  };

  const MAIN_ACCOUNT: SelectOption = {
    label: t("common.mainAccount"),
    value: AccountType.MAIN,
  };

  const memoizedOptions = useMemo(() => {
    if (Array.isArray(subAccounts) && subAccounts.length) {
      return [
        ALL_ACCOUNTS,
        MAIN_ACCOUNT,
        ...subAccounts.map<SelectOption>((value) => ({
          value: value.id,
          label: value?.description || formatAddress(value?.id),
        })),
      ];
    }
    return [ALL_ACCOUNTS, MAIN_ACCOUNT];
  }, [subAccounts]);

  return (
    <Flex
      // p={6}
      direction={"column"}
      itemAlign={"start"}
      gap={4}
      width="100%"
      height="100%"
    >
      <Flex>
        <Text size="lg">{t("common.positions")}</Text>
      </Flex>
      <Divider
        className={[
          "oui-w-full",
          // Below 1024 the 44 nav bar carries the page name: the title row
          // before the divider and the divider itself are hidden.
          "max-xl:oui-hidden max-xl:[:has(+&)]:oui-hidden",
        ].join(" ")}
      />
      {/* 24 (title) + 1 (divider) + 32 (two gaps of 16); full height below 1024 */}
      <Box
        width="100%"
        className={[
          "oui-h-[calc(100%_-_57px)] max-xl:oui-h-full oui-overflow-hidden",
          // One card around the table: 8 radius, panel fill, 1px hairline,
          // 24 padding (16 below 1024).
          "oui-rounded oui-border oui-border-line oui-bg-base-9",
          "oui-px-gutter oui-pb-gutter max-xl:oui-px-gutter-dense max-xl:oui-pb-gutter-dense",
          // Rows 48 on desktop; below 1024 the same rows become 60 tall list rows.
          "max-xl:[&_.oui-table-tbody-tr]:oui-h-row-dense",
          // Filters as small dropdown chips above each table: pill 36 tall on
          // phones and 32 from 1024, control fill in both themes without a
          // border, 14/600 label, 8 apart.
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
        ].join(" ")}
      >
        <Tabs
          value={tab}
          onValueChange={(e) => setTab(e as any)}
          variant="text"
          size="md"
          classNames={{
            tabsList: "!oui-border-none",
            // Below the 44 underline strip and its 1px hairline.
            tabsContent: "oui-h-[calc(100%_-_45px)]",
            // 14/600 on desktop, 16/600 below 1024.
            trigger: "oui-group max-xl:oui-text-base",
          }}
          className="oui-h-full"
        >
          <TabPanel value={TabsType.positions} title={t("common.positions")}>
            {isMainAccount ? (
              <>
                <DataFilter
                  onFilter={onAccountFilter}
                  items={[
                    {
                      type: "select",
                      name: "account",
                      value: selectedAccount,
                      options: memoizedOptions,
                    },
                  ]}
                />
                <CombinePositionsWidget
                  selectedAccount={selectedAccount}
                  {...props}
                />
              </>
            ) : (
              <PositionsWidget {...props} enableSortingStorage={false} />
            )}
          </TabPanel>
          <TabPanel
            value={TabsType.positionHistory}
            title={t("positions.positionHistory")}
          >
            <PositionHistoryWidget {...props} enableSortingStorage={false} />
          </TabPanel>
          <TabPanel value={TabsType.liquidation} title={<LiquidationTab />}>
            <LiquidationWidget />
          </TabPanel>
        </Tabs>
      </Box>
    </Flex>
  );
};

const LiquidationTab: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div className="oui-flex oui-gap-x-1">
      <span>{t("positions.liquidation")}</span>
      <Tooltip
        className="oui-max-w-72 oui-bg-base-6"
        content={
          <div>
            <div className="oui-text-pretty">
              {t("positions.Liquidation.tooltip.liquidation")}
            </div>
            <div>
              <a
                href="https://paxeer-network.network/docs/introduction/trade-on-paxeer-network/perpetual-futures/liquidations"
                target="_blank"
                rel="noopener noreferrer"
                className="oui-text-primary"
              >
                {t("positions.Liquidation.tooltip.viewMore")}
              </a>
            </div>
          </div>
        }
        arrow={{
          className: "oui-fill-base-6",
        }}
      >
        <button className="oui-hidden group-data-[state=active]:oui-block">
          <InfoCircleIcon />
        </button>
      </Tooltip>
    </div>
  );
};
