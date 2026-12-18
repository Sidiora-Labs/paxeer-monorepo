import { FC, useState } from "react";
import { DataTable, cn } from "@paxeer-network/ui";
import { useFundingOverviewColumns } from "./columns";
import { FundingOverviewReturn } from "./fundingOverview.script";

export type MobileFundingOverviewProps = FundingOverviewReturn;

export const MobileFundingOverview: FC<MobileFundingOverviewProps> = (
  props,
) => {
  const { dataSource, isLoading, onSort } = props;
  const [selectedPeriod, setSelectedPeriod] = useState("1dPositive");

  const columns = useFundingOverviewColumns(selectedPeriod, setSelectedPeriod);

  return (
    <DataTable
      columns={
        dataSource.some((row) => row.estFunding != null)
          ? columns
          : columns.filter((column) => column.dataIndex !== "estFunding")
      }
      dataSource={dataSource}
      loading={isLoading}
      onRow={() => {
        return {
          className: cn("!oui-h-14 oui-cursor-pointer"),
        };
      }}
      classNames={{
        header: "oui-h-9 oui-text-xs",
        body: "oui-text-sm [&_.oui-text-2xs]:oui-text-sm",
      }}
      onSort={onSort}
      manualSorting
      generatedRowKey={(record) => record.symbol}
    />
  );
};
