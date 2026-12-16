import type { FC } from "react";
import { cn } from "@paxeer-network/ui";
import { DataTable } from "@paxeer-network/ui";
import { useFundingColumns } from "./columns";
import { FundingComparisonReturn } from "./fundingComparison.script";

export const FundingComparison: FC<FundingComparisonReturn> = (props) => {
  const columns = useFundingColumns();

  return (
    <DataTable
      columns={columns}
      dataSource={props.dataSource}
      loading={props.isLoading}
      onRow={() => {
        return {
          className: cn("!oui-h-row-setting oui-cursor-pointer"),
        };
      }}
      classNames={{
        header: "oui-h-10",
        body: "oui-num oui-text-xs",
      }}
      bordered
      pagination={props.pagination}
    />
  );
};
