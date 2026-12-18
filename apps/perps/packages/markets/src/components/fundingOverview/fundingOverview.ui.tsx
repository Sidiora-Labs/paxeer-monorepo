import { FC, useState } from "react";
import { DataTable, cn } from "@paxeer-network/ui";
import { useFundingOverviewColumns } from "./columns";
import { FundingOverviewReturn } from "./fundingOverview.script";

export type FundingOverviewProps = FundingOverviewReturn;

export const FundingOverview: FC<FundingOverviewProps> = (props) => {
  const { dataSource, isLoading, pagination, onSort } = props;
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
      bordered
      onRow={() => {
        return {
          className: cn(
            "!oui-h-row-setting oui-cursor-pointer",
            "[&>td:nth-child(1)_.oui-text-xs:not(.oui-rounded-sm)]:oui-text-sm",
          ),
        };
      }}
      classNames={{
        header: "oui-h-10",
        body: "oui-num oui-text-sm",
      }}
      pagination={pagination}
      onSort={onSort}
      manualSorting
      generatedRowKey={(record) => record.symbol}
    />
  );
};
