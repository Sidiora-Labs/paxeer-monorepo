import { FC, useCallback } from "react";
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

  const onMarketRow = useCallback(
    (record: any) => ({
      className: cn("oui-h-row-dense", props.rowClassName),
      onMouseDown: (event: React.MouseEvent<HTMLTableRowElement>) => {
        // Blurring the search field can scroll the row away before click.
        if (
          event.button === 0 &&
          document.activeElement?.closest(".oui-expandMarkets-search-input") &&
          !(event.target as Element).closest("button, a, [role=button]")
        ) {
          event.preventDefault();
        }
      },
      onClick: () => {
        onSymbolChange?.(record);
        favorite.addToHistory(record);
      },
    }),
    [favorite, onSymbolChange, props.rowClassName],
  );
  const getMarketRowKey = useCallback((record: any) => record.symbol, []);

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
            "oui-tabular-nums [.oui-expandMarkets-list_&_.oui-table-tbody-td]:oui-py-0 [.oui-layout-grid-item_.oui-expandMarkets-list_&_td:first-child]:!oui-ps-1 [.oui-layout-grid-item_.oui-expandMarkets-list_&_td:last-child]:!oui-pe-1",
            loading && "oui-invisible",
            props.tableClassNames?.body,
          ),
          header: cn(
            "oui-h-8 xl:oui-h-10 oui-text-2xs [.oui-expandMarkets-list_&>th]:!oui-tracking-normal [.oui-expandMarkets-list_&>th]:!oui-normal-case [.oui-expandMarkets-list_&>th]:!oui-font-normal [.oui-expandMarkets-list_&_th_div]:oui-gap-x-0.5 [.oui-expandMarkets-list_&_svg]:oui-shrink-0 [.oui-expandMarkets-list_&>th:not(:first-child)>div]:oui-flex [.oui-expandMarkets-list_&>th:not(:first-child)>div]:oui-justify-end [.oui-layout-grid-item_.oui-expandMarkets-list_&>th:first-child]:!oui-ps-1 [.oui-layout-grid-item_.oui-expandMarkets-list_&>th:last-child]:!oui-pe-1 [.oui-layout-grid-item_.oui-expandMarkets-list_&>th:nth-child(1)]:!oui-w-[96px] [.oui-layout-grid-item_.oui-expandMarkets-list_&>th:nth-child(2)]:!oui-w-[64px] [.oui-layout-grid-item_.oui-expandMarkets-list_&>th:nth-child(3)]:!oui-w-[67px] [.oui-layout-grid-item_.oui-expandMarkets-list_&_th_div]:!oui-gap-x-0 [.oui-layout-grid-item_.oui-expandMarkets-list_&_th_svg]:!oui-size-2.5",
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
        onRow={onMarketRow}
        generatedRowKey={getMarketRowKey}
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
