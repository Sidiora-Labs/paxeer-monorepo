import React, { useMemo } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import type { Column } from "@paxeer-network/ui";
import { numberToHumanStyle } from "@paxeer-network/utils";
import type { FeeDataType } from "./feeTier.script";

export const useFeeTierColumns = () => {
  const { t } = useTranslation();
  return useMemo<Column<FeeDataType>[]>(() => {
    return [
      {
        title: t("portfolio.feeTier.column.tier"),
        dataIndex: "tier",
        align: "left",
        width: 100,
      },
      {
        title: `${t("common.select.14d")} ${t("common.volume")} (USDL)`,
        dataIndex: "volume",
        align: "center",
        width: 180,
        render: (val, record) => {
          return (
            record.volume_node ??
            (record.volume_min == null
              ? "--"
              : "≥ " + numberToHumanStyle(record.volume_min, 0))
          );
        },
      },
      {
        title: t("portfolio.feeTier.header.makerFeeRate"),
        dataIndex: "maker_fee",
        align: "right",
        width: 150,
      },
      {
        title: t("portfolio.feeTier.header.takerFeeRate"),
        dataIndex: "taker_fee",
        align: "right",
        width: 150,
      },
    ];
  }, [t]);
};
