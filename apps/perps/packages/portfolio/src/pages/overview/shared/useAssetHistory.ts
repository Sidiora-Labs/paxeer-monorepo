import { useCallback, useMemo, useRef, useState } from "react";
import { subDays, format } from "date-fns";
import {
  useAssetsHistory,
  useCollateral,
  useIndexPricesStream,
  useLocalStorage,
  usePrivateQuery,
  useStatisticsDaily,
  useUserStatistics,
  useBalanceTopic,
} from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { API } from "@paxeer-network/types";
import { Decimal, zero } from "@paxeer-network/utils";

export enum PeriodType {
  WEEK = "7D",
  MONTH = "30D",
  QUARTER = "90D",
}

export const useAssetsHistoryData = (
  localKey: string,
  options?: { isRealtime?: boolean },
) => {
  const [today] = useState(() => new Date());
  const todayUtc = useMemo(
    () =>
      new Date(
        Date.UTC(
          today.getUTCFullYear(),
          today.getUTCMonth(),
          today.getUTCDate(),
        ),
      ),
    [today],
  );

  const { getIndexPrice } = useIndexPricesStream();
  // const { account } = useAccount();

  const { t } = useTranslation();

  const { isRealtime = false } = options || {};
  const periodTypes = Object.values(PeriodType);

  const [period, setPeriod] = useLocalStorage<PeriodType>(
    localKey,
    PeriodType.WEEK,
  );

  const convertToUSDCAndOperate = useCallback(
    (inputs: {
      token: string;
      amount: string | number;
      value: Decimal;
      op?: "add" | "sub";
    }): Decimal => {
      const { token, amount, value, op = "sub" } = inputs;
      if (!token || amount == null || amount === "") return value;
      if (token.toUpperCase() === "USDC") {
        return op === "add" ? value.add(amount) : value.sub(amount);
      } else {
        const indexPrice = getIndexPrice(token);
        if (indexPrice) {
          const delta = new Decimal(amount).mul(indexPrice);
          return op === "add" ? value.add(delta) : value.sub(delta);
        }
        return value;
      }
    },
    [getIndexPrice],
  );

  const periodLabel = useMemo<Record<PeriodType, string>>(() => {
    return {
      [PeriodType.WEEK]: t("common.select.7d"),
      [PeriodType.MONTH]: t("common.select.30d"),
      [PeriodType.QUARTER]: t("common.select.90d"),
    };
  }, [t]);

  const { totalValue } = useCollateral();

  const getStartDate = (value: PeriodType) => {
    const days =
      value === PeriodType.MONTH ? 35 : value === PeriodType.QUARTER ? 95 : 10;
    const start = new Date(todayUtc);
    start.setUTCDate(start.getUTCDate() - days);
    return start;
  };

  const periodValue = useMemo(() => {
    switch (period) {
      case PeriodType.WEEK:
        return 7;
      case PeriodType.MONTH:
        return 30;
      case PeriodType.QUARTER:
        return 90;
      default:
        return 7;
    }
  }, [period]);

  const [startDate, setStartDate] = useState(getStartDate(period));
  // const nowStamp = useRef(new Date().getTime().toString());
  // const now = useRef(new Date());

  // Use 23:59:59 of the current day as the endDate to ensure coverage of the entire day's transactions.
  const endDate = useMemo(() => {
    const end = new Date(todayUtc);
    end.setUTCHours(23, 59, 59, 999);
    return end;
  }, [today]);

  const totalDeposit = useRef<Decimal>(zero);

  // get transfer history
  const { data: transferOutHistory, mutate: mutateTransferOut } =
    usePrivateQuery<API.TransferHistory>(
      `/v1/internal_transfer_history?page=1&size=200&side=OUT&start_t=${startDate.getTime()}&end_t=${endDate.getTime()}`,
      {
        revalidateOnFocus: false,
      },
    );
  const { data: transferInHistory, mutate: mutateTransferIn } =
    usePrivateQuery<API.TransferHistory>(
      `/v1/internal_transfer_history?page=1&size=200&side=IN&start_t=${startDate.getTime()}&end_t=${endDate.getTime()}`,
      {
        revalidateOnFocus: false,
      },
    );

  const [history, historyState] = useStatisticsDaily(
    {
      startDate: startDate.toISOString().split("T")[0],
      endDate: endDate.toISOString().split("T")[0],
    },
    {
      ignoreAggregation: true,
    },
  );

  const historyFailed = Boolean(historyState?.error);
  const historyLoading = Boolean(historyState?.isLoading);
  const balanceHistory = useMemo(
    () => (history ?? []).filter((row) => row?.account_value != null),
    [history],
  );
  const data = useMemo(() => {
    if (historyFailed || historyLoading) return [];
    const rows = history ?? [];
    return rows.some(
      (row) =>
        row?.account_value != null || row?.pnl !== 0 || row?.perp_volume !== 0,
    )
      ? rows
      : [];
  }, [history, historyFailed, historyLoading]);

  const [userStatistics] = useUserStatistics();

  const todayVolume = useMemo(
    () => userStatistics?.perp_trading_volume_today ?? 0,
    [userStatistics],
  );

  // Refresh the transfer history once after the balance change event.
  const lastBalanceEventRef = useRef<number>(0);
  const refreshTransferHistory = useCallback(() => {
    const now = Date.now();
    if (now - lastBalanceEventRef.current < 15000) {
      return;
    }
    lastBalanceEventRef.current = now;
    mutateTransferOut?.(undefined, true);
    mutateTransferIn?.(undefined, true);
  }, [mutateTransferOut, mutateTransferIn]);

  useBalanceTopic({
    onMessage: () => {
      refreshTransferHistory();
    },
  });

  // get deposit & withdraw records to calculate the current PNL
  const [assetHistory] = useAssetsHistory({
    startTime: subDays(today, 2).getTime(),
    endTime: endDate.getTime(),
    pageSize: 50,
  });

  // get all deposit records to calculate the ROI
  const [allDepositHistory] = useAssetsHistory({
    side: "DEPOSIT",
    startTime: subDays(today, periodValue).getTime(),
    endTime: endDate.getTime(),
    pageSize: 200,
  });

  const totalDepositForROI = useMemo(() => {
    return allDepositHistory
      ?.filter((item) => item?.trans_status === "COMPLETED")
      .reduce((acc, item) => {
        return acc.add(
          // item.amount
          convertToUSDCAndOperate({
            token: item.token,
            amount: item.amount,
            value: zero,
            op: "add",
          }),
        );
      }, zero);
  }, [allDepositHistory, convertToUSDCAndOperate]);

  const totalTransferInForROI = useMemo(() => {
    if (!Array.isArray(transferInHistory)) {
      return zero;
    }
    return transferInHistory
      ?.filter((item) => item?.status === "COMPLETED")
      .reduce((acc, item) => {
        return acc.add(
          convertToUSDCAndOperate({
            token: item.token,
            amount: item.amount,
            value: zero,
            op: "add",
          }),
        );
      }, zero);
  }, [transferInHistory, convertToUSDCAndOperate]);

  const onPeriodChange = (value: PeriodType) => {
    setStartDate(getStartDate(value));
    setPeriod(value);
  };

  // const lastItem = data[data.length - 1];

  const lastItem = useMemo(() => {
    return balanceHistory.length > 0
      ? balanceHistory[balanceHistory.length - 1]
      : null;
  }, [balanceHistory]);

  const totalTransferIn = useMemo(() => {
    if (!Array.isArray(transferInHistory)) {
      return null;
    }
    if (
      lastItem == null ||
      transferInHistory?.length === 0 ||
      lastItem.snapshot_time == null
    ) {
      return zero;
    }
    const list = transferInHistory?.filter((item) => {
      return (
        item?.status === "COMPLETED" &&
        item.created_time > lastItem?.snapshot_time
      );
    });
    return list?.reduce((acc, item) => {
      return acc.add(
        convertToUSDCAndOperate({
          token: item.token,
          amount: item.amount,
          value: zero,
          op: "add",
        }),
      );
    }, zero);
  }, [transferInHistory, lastItem, convertToUSDCAndOperate]);

  const totalTransferOut = useMemo(() => {
    if (!Array.isArray(transferOutHistory)) {
      return null;
    }
    if (
      lastItem == null ||
      transferOutHistory?.length === 0 ||
      lastItem.snapshot_time == null
    ) {
      return zero;
    }
    const list = transferOutHistory?.filter((item) => {
      return (
        item?.status === "COMPLETED" &&
        item.created_time > lastItem?.snapshot_time
      );
    });

    return list?.reduce((acc, item) => {
      return acc.add(
        convertToUSDCAndOperate({
          token: item.token,
          amount: item.amount,
          value: zero,
          op: "add",
        }),
      );
    }, zero);
  }, [transferOutHistory, lastItem, convertToUSDCAndOperate]);

  const calculateLastPnl = (inputs: {
    lastItem: API.DailyRow;
    assetHistory: ReadonlyArray<API.AssetHistoryRow> | API.AssetHistoryRow[];
    transferHistory: {
      OUT: Decimal;
      IN: Decimal;
    };
    totalValue: number | null;
  }) => {
    if (totalValue == null) {
      return null;
    }
    // today daily pnl = totalValue - lastItem.account_value - deposit + withdraw
    let value = new Decimal(inputs.totalValue ?? 0).sub(
      inputs.lastItem.account_value ?? 0,
    );

    // subtraction of deposit and withdraw
    if (
      Array.isArray(inputs.assetHistory) &&
      inputs.assetHistory.length > 0 &&
      inputs.lastItem.snapshot_time != null
    ) {
      // find a list with the timestamp greater than the last item timestamp and trans_status = success;
      const list = [];

      for (let i = 0; i < inputs.assetHistory.length; i++) {
        const item = inputs.assetHistory[i];
        if (item && item.created_time > inputs.lastItem.snapshot_time) {
          list.push(item);
        }
      }

      // calculate the sum of deposit and withdraw
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (item.side === "DEPOSIT") {
          if (item?.trans_status === "COMPLETED") {
            value = convertToUSDCAndOperate({
              token: item.token,
              amount: item.amount,
              value,
              op: "sub",
            });

            totalDeposit.current = convertToUSDCAndOperate({
              token: item.token,
              amount: item.amount,
              value: totalDeposit.current,
              op: "add",
            });
          }
        } else if (item.side === "WITHDRAW") {
          if (item?.trans_status !== "FAILED") {
            value = convertToUSDCAndOperate({
              token: item.token,
              amount: item.amount,
              value,
              op: "add",
            });
          }
        }
      }
    }

    value = value
      .sub(inputs.transferHistory.IN)
      .add(inputs.transferHistory.OUT);

    return value.toNumber();
  };

  const calculate = (
    data: API.DailyRow[],
    totalValue: number | null,
    totalTransferIn: Decimal,
    totalTransferOut: Decimal,
    todayVol: number,
  ) => {
    const lastItem =
      [...data].reverse().find((row) => row?.account_value != null) ??
      data[data.length - 1];

    return {
      ...lastItem,
      date: getUTCStr(today),
      perp_volume: todayVol,
      base_account_value: lastItem?.account_value ?? 0,
      account_value:
        totalValue !== null ? totalValue : (lastItem?.account_value ?? 0),
      pnl:
        calculateLastPnl({
          lastItem,
          assetHistory,
          totalValue,
          transferHistory: {
            OUT: totalTransferOut,
            IN: totalTransferIn,
          },
        }) ?? 0,
      __isCalculated: true,
    };
  };

  const mergeData = (
    data: ReadonlyArray<API.DailyRow> | API.DailyRow[],
    totalValue: number | null,
    totalTransferIn: Decimal,
    totalTransferOut: Decimal,
    todayVol: number,
  ) => {
    if (!Array.isArray(data) || data.length === 0) {
      return data;
    }

    if (data[data.length - 1].date === getUTCStr(todayUtc)) {
      return data;
    }
    if (!data.some((row) => row?.account_value != null)) return data;

    return data.concat([
      calculate(data, totalValue, totalTransferIn, totalTransferOut, todayVol),
    ]);
  };

  const calculateData = (
    data: ReadonlyArray<API.DailyRow> | API.DailyRow[],
    realtime: boolean,
    totalValue: number | null,
    totalTransferIn: Decimal,
    totalTransferOut: Decimal,
    todayVol: number,
  ) => {
    const _data = !realtime
      ? data
      : mergeData(
          data,
          totalValue,
          totalTransferIn,
          totalTransferOut,
          todayVol,
        );

    return _data.slice(Math.max(0, _data.length - periodValue));
  };

  const calculatedData = useMemo(() => {
    /**
     * need the totalValue and data are all ready, else return null;
     */
    if (historyFailed || (totalValue == null && balanceHistory.length > 0)) {
      return [];
    }
    // if the transferOutHistory or transferInHistory is not ready, return null;

    if (
      balanceHistory.length > 0 &&
      (totalTransferOut === null || totalTransferIn === null)
    ) {
      return [];
    }
    return calculateData(
      data,
      isRealtime,
      totalValue,
      totalTransferIn,
      totalTransferOut,
      todayVolume,
    );
  }, [
    data,
    totalValue,
    assetHistory,
    isRealtime,
    getIndexPrice,
    totalTransferIn,
    totalTransferOut,
    todayVolume,
    historyFailed,
    balanceHistory,
  ]);

  // Balance charts must exclude trade-only rows while performance charts keep them.
  const balanceData = useMemo(
    () => calculatedData.filter((row) => row?.account_value != null),
    [calculatedData],
  );

  const todayPerformance = useMemo(() => {
    if (!Array.isArray(calculatedData) || calculatedData.length === 0) {
      return null;
    }

    const todayRow = calculatedData[
      calculatedData.length - 1
    ] as API.DailyRow & {
      base_account_value?: number;
      __isCalculated?: boolean;
    };

    if (!todayRow.__isCalculated) {
      return null;
    }

    const baseAccountValue =
      typeof todayRow.base_account_value === "number"
        ? todayRow.base_account_value
        : (todayRow.account_value ?? 0);

    let roi: Decimal | null = null;
    if (baseAccountValue) {
      roi = new Decimal(todayRow.pnl ?? 0).div(baseAccountValue);
    }

    return {
      pnl: todayRow.pnl,
      roi: roi == null ? null : roi.toNumber(),
      vol: todayRow.perp_volume ?? 0,
    };
  }, [calculatedData]);

  const aggregateValue = useMemo(() => {
    let vol = zero;
    let pnl = zero;
    let roi: Decimal | null = zero;

    if (Array.isArray(calculatedData) && calculatedData.length) {
      calculatedData.forEach((d) => {
        vol = vol.add(d.perp_volume ?? 0);
        pnl = pnl.add(d.pnl ?? 0);
      });

      const tail = calculatedData[0];

      const dataTailIndex = data.findIndex((d) => d.date === tail.date);

      let lastAccountValue: number | undefined;
      for (let index = dataTailIndex - 1; index >= 0; index -= 1) {
        if (data[index]?.account_value != null) {
          lastAccountValue = data[index].account_value;
          break;
        }
      }

      if (lastAccountValue == null || lastAccountValue === 0) {
        roi = null;
      } else {
        roi = pnl.div(
          totalTransferInForROI
            .add(lastAccountValue)
            .add(totalDepositForROI ?? zero),
        );
      }
    }

    return {
      vol: vol.toNumber(),
      pnl: pnl.toNumber(),
      roi: roi == null ? null : roi.toNumber(),
    };
  }, [
    calculatedData,
    data,
    totalTransferInForROI,
    totalDepositForROI,
    historyFailed,
  ]);

  const createFakeData = (
    start: Partial<API.DailyRow>,
    end: Partial<API.DailyRow>,
  ) => {
    return Array.from({ length: 2 }, (_, i) => {
      const date = format(i === 0 ? startDate : new Date(), "yyyy-MM-dd");
      return { date, ...(i === 0 ? start : end) };
    });
  };

  return {
    periodTypes,
    period: period as PeriodType,
    onPeriodChange: onPeriodChange,
    periodLabel: periodLabel,
    curPeriod: periodLabel[period as PeriodType],
    // data: calculatedDataUpdateByIndexPrice, // calculatedData,
    data: calculatedData, // calculatedData,
    aggregateValue,
    createFakeData,
    volumeUpdateDate: data?.[data.length - 1]?.date ?? "",
    todayPerformance,
    historyFailed,
    historyLoading,
    balanceData,
  } as const;
};

export type useAssetsHistoryDataReturn = ReturnType<
  typeof useAssetsHistoryData
>;

function getUTCStr(date: Date) {
  const year = date.getUTCFullYear();
  const month = `0${date.getUTCMonth() + 1}`.slice(-2);
  const day = `0${date.getUTCDate()}`.slice(-2);

  return `${year}-${month}-${day}`;
}
