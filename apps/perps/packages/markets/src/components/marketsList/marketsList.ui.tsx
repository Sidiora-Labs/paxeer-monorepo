import { FC } from "react";
import { cn, DataTable } from "@paxeer-network/ui";
import { CollapseMarkets } from "../collapseMarkets";
import { useMarketsContext } from "../marketsProvider";
import { LowVolumeEmptyView } from "../shared/lowVolumeEmptyView";
import { useSideMarketsColumns } from "../sideMarkets/column";
import { type MarketsListScriiptReturn } from "./marketsList.script";
import { type MarketsListWidgetProps } from "./marketsList.widget";

export type MarketsListProps = MarketsListScriiptReturn &
  Pick<
    MarketsListWidgetProps,
    | "getColumns"
    | "panelSize"
    | "tableClassNames"
    | "rowClassName"
    | "initialSort"
    | "renderHeader"
    | "emptyView"
  >;

export const MarketsList: FC<MarketsListProps> = (props) => {
  const {
    loading,
    dataSource,
    isHiddenByLowVolumeFilter,
    favorite,
    onSort,
    initialSort,
    getColumns,
    panelSize,
    isFavoritesList,
    renderHeader,
    emptyView,
  } = props;

  const { symbol, onSymbolChange } = useMarketsContext();

  const sideColumns = useSideMarketsColumns(favorite, isFavoritesList);

  const columns =
    typeof getColumns === "function"
      ? getColumns(favorite, isFavoritesList)
      : sideColumns;

  if (panelSize === "small") {
    return null;
  }

  if (panelSize === "middle") {
    return <CollapseMarkets dataSource={dataSource} />;
  }

  return (
    <>
      {renderHeader?.(favorite)}
      <DataTable
        classNames={{
          root: props.tableClassNames?.root,
          body: cn(
            "oui-tabular-nums [.oui-expandMarkets-list_&_.oui-table-tbody-td]:oui-py-0",
            loading && "oui-invisible",
            props.tableClassNames?.body,
          ),
          header: cn(
            "oui-h-8 xl:oui-h-10 oui-text-2xs [.oui-expandMarkets-list_&>th]:!oui-tracking-normal [.oui-expandMarkets-list_&>th]:!oui-normal-case [.oui-expandMarkets-list_&>th]:!oui-font-normal [.oui-expandMarkets-list_&_th_div]:oui-gap-x-0.5 [.oui-expandMarkets-list_&_svg]:oui-shrink-0 [.oui-expandMarkets-list_&>th:not(:first-child)>div]:oui-flex [.oui-expandMarkets-list_&>th:not(:first-child)>div]:oui-justify-end",
            props.tableClassNames?.header,
          ),
          scroll: props.tableClassNames?.scroll,
          empty: isHiddenByLowVolumeFilter
            ? "oui-items-start oui-pt-16"
            : "oui-items-start oui-mt-6",
        }}
        columns={columns}
        loading={loading}
        dataSource={dataSource}
        onRow={(record) => {
          return {
            className: cn("oui-h-row-dense", props.rowClassName),
            onClick: () => {
              onSymbolChange?.(record);
              favorite.addToHistory(record);
            },
          };
        }}
        generatedRowKey={(record) => record.symbol}
        rowSelection={{ [symbol!]: true }}
        onSort={onSort}
        initialSort={
          initialSort
            ? { sortKey: initialSort.sortKey, sort: initialSort.sortOrder }
            : undefined
        }
        manualSorting
        emptyView={
          isHiddenByLowVolumeFilter ? <LowVolumeEmptyView /> : emptyView
        }
      />
    </>
  );
};
