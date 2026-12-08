import type { FC } from "react";
import { cn } from "@paxeer-network/ui";
import { DataTable } from "@paxeer-network/ui";
import { useFundingColumns } from "./columns";
import { FundingComparisonReturn } from "./fundingComparison.script";

export const MobileFundingComparison: FC<FundingComparisonReturn> = (props) => {
  const columns = useFundingColumns();

  return (
    <DataTable
      columns={columns}
      dataSource={props.dataSource}
      loading={props.isLoading}
      onRow={() => {
        return {
          className: cn("!oui-h-14 oui-cursor-pointer"),
        };
      }}
      onSort={props.onSort}
      classNames={{
        header: "oui-h-9 oui-text-xs",
        body: "oui-text-sm [&_.oui-text-2xs]:oui-text-sm",
      }}
      manualSorting
    />
  );
};
