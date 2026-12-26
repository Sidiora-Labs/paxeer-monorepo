import { PauseRow } from "@paxeer-network/ui/marketPause";
import { FC } from "react";
import { cn, DataTable } from "@paxeer-network/ui";
import { useMarketsContext } from "../marketsProvider";
import { LowVolumeEmptyView } from "../shared/lowVolumeEmptyView";
import { useMarketsListFullColumns } from "./column";
import {
  type MarketsListFullType,
  type UseMarketsListFullReturn,
} from "./marketsListFull.script";

export type MarketsListFullProps = UseMarketsListFullReturn & {
  type?: MarketsListFullType;
};

export const MarketsListFull: FC<MarketsListFullProps> = (props) => {
  const {
    loading,
    dataSource,
    isHiddenByLowVolumeFilter,
    favorite,
    onSort,
    initialSort,
    type,
    pagination,
  } = props;

  const { symbol, onSymbolChange } = useMarketsContext();

  const columns = useMarketsListFullColumns(favorite, false);

  return (
    <DataTable
      bordered
      columns={columns}
      renderRowContainer={(record, _index, children) => (
        <>
          {children}
          <PauseRow symbol={record.symbol} columns={columns.length} />
        </>
      )}
      loading={loading}
      dataSource={dataSource}
      onRow={(record, index) => {
        return {
          className: cn(
            "!oui-h-control-xl oui-cursor-pointer",
            "[&>td:nth-child(2)_.oui-text-xs:not(.oui-rounded-sm)]:oui-text-sm",
            "[&>td:nth-child(2)_span.oui-rounded-full]:oui-size-6",
          ),
          onClick: () => {
            onSymbolChange?.(record);
            favorite.addToHistory(record);
          },
          "data-testid": `oui-testid-markets-${
            type === "new"
              ? "newListing"
              : type === "rwa"
                ? "rwa"
                : type === "preTge"
                  ? "preTge"
                  : "all"
          }-tr-${record.symbol}`,
        };
      }}
      generatedRowKey={(record) => record.symbol}
      rowSelection={{ [symbol!]: true }}
      onSort={onSort}
      initialSort={initialSort}
      pagination={pagination}
      classNames={{
        body: cn(loading && "oui-invisible"),
        header: "oui-h-10",
        empty: isHiddenByLowVolumeFilter
          ? "oui-items-start oui-pt-16"
          : undefined,
      }}
      manualSorting
      emptyView={isHiddenByLowVolumeFilter ? <LowVolumeEmptyView /> : undefined}
    />
  );
};
