/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useMemo } from "react";
import { useAccountFeeTier } from "@paxeer-network/hooks";
import type { Column, TanstackColumn } from "@paxeer-network/ui";

import { useFeeTierColumns } from "./column";
import { dataSource as defaultDataSource } from "./dataSource";

export type useFeeTierScriptReturn = ReturnType<typeof useFeeTierScript>;

export type UseFeeTierScriptOptions = {
  dataAdapter?: (
    columns: Column<any>[],
    dataSource: any[],
    context?: {
      tier?: number;
    },
  ) => {
    columns: Column<any>[];
    dataSource: any[];
  };
  headerDataAdapter?: (original: any[]) => any[];
  onRow?: (
    record: any,
    index: number,
  ) => {
    normal?: any;
    active?: any;
  };
  onCell?: (
    column: TanstackColumn<any>,
    record: any,
    index: number,
  ) => {
    normal?: any;
    active?: any;
  };
};

export interface FeeDataType {
  tier: number | null;
  volume_min?: number | null;
  volume_max?: number | null;
  volume_node?: React.ReactNode;
  or?: string | null;
  maker_fee: string;
  taker_fee: string;
}

export const useFeeTierScript = (options?: UseFeeTierScriptOptions) => {
  const { dataAdapter, headerDataAdapter, onRow, onCell } = options || {};
  const account = useAccountFeeTier();
  const tier = account?.tier;
  const cols = useFeeTierColumns();

  const { columns, dataSource } = useMemo(() => {
    return typeof dataAdapter === "function"
      ? dataAdapter(cols, defaultDataSource, { tier: tier! })
      : { columns: cols, dataSource: defaultDataSource };
  }, [dataAdapter, cols, tier]);

  return {
    tier,
    vol: account?.volume,
    maker: account?.maker,
    taker: account?.taker,
    columns: columns,
    dataSource: dataSource,
    onRow: onRow,
    onCell: onCell,
    headerDataAdapter: headerDataAdapter,
  };
};
