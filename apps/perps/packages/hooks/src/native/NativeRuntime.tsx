import {
  hasStaleReadings,
  PAUSE_CONFIRM_MS,
} from "@paxeer-network/paxeer-backend/marketPause";
import { useState, useEffect, useLayoutEffect, useMemo } from "react";
import { formatUnits } from "viem";
import { useAccount as useWagmiAccount } from "@paxeer-network/paxeer-backend/walletRuntime";
import { Decimal } from "@paxeer-network/utils";
import { Account, SimpleDI } from "@paxeer-network/core";
import {
  getNativeSnapshot,
  updateNativeSnapshot,
} from "@paxeer-network/paxeer-backend/runtime";
import {
  nativeSymbols,
  nativeTokens,
  nativeChains,
  nativeMarketRows,
} from "@paxeer-network/paxeer-backend/nativeMetadata";
import {
  nativeAccountInfo,
  nativePositionRows,
  nativePositionTotals,
  nativeHoldingRows,
} from "@paxeer-network/paxeer-backend/nativeClient";
import { COLLATERAL_TOKENS } from "@paxeer-network/paxeer-backend/core/perps/config";
import {
  useMarketsFrame,
  useMarkOpens,
  withMarkOpen,
  type MarketSnapshot,
} from "@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream";
import {
  isPriceFresh,
  usePriceFreshness,
} from "@paxeer-network/paxeer-backend/hooks/perps/usePriceFreshness";
import { usePerpsMarkets } from "@paxeer-network/paxeer-backend/hooks/perps/usePerpsMarkets";
import { useFeeTier } from "@paxeer-network/paxeer-backend/hooks/perps/useFeeTier";
import { useMarginMode } from "@paxeer-network/paxeer-backend/hooks/perps/useMarginMode";
import { usePortfolioStats } from "@paxeer-network/paxeer-backend/hooks/perps/usePortfolioStats";
import { getWalletBalance } from "@paxeer-network/paxeer-backend/hooks/perps/useVault";
import { activePoll } from "@paxeer-network/paxeer-backend/core/net/realtime";
import { useApiStatusStore } from "../next/apiStatus/apiStatus.store";
import { useAppStore } from "../paxeer-network/appStore";
import { useSymbolStore } from "../provider/store/symbolStore";
import { useMarkPriceStore } from "../paxeer-network/useMarkPrice/useMarkPriceStore";
import {
  usePositionStore,
  POSITION_EMPTY,
} from "../paxeer-network/usePositionStream/usePosition.store";
import { getPrecisionByNumber } from "@paxeer-network/utils";
import { useMainnetChainsStore } from "../provider/store/chainInfoMainStore";
import { useTestnetChainsStore } from "../provider/store/chainInfoTestStore";
import { useMainTokenStore } from "../provider/store/mainTokenStore";
import { useTestTokenStore } from "../provider/store/testTokenStore";
import { useMarketStore } from "../paxeer-network/useMarket/market.store";
const EMPTY_CATALOG: ReturnType<typeof usePerpsMarkets>["catalog"] = [];
const EMPTY_MARKETS: Pick<
  MarketSnapshot,
  "symbol" | "mark_price" | "price_updated_at"
>[] = [];

export function NativeRuntime() {
  const wallet = useWagmiAccount();
  const { catalog: loadedCatalog } = usePerpsMarkets();
  const catalog = loadedCatalog.length ? loadedCatalog : EMPTY_CATALOG;
  const frame = useMarketsFrame();
  const opens = useMarkOpens();
  const [chainMarkets, setChainMarkets] = useState(EMPTY_MARKETS);
  const [quotesPending, setQuotesPending] = useState(true);
  const [watchStale, setWatchStale] = useState(false);
  const [walletBalanceVersion, setWalletBalanceVersion] = useState(0);
  // Retained rows are display-only until the new socket sends a catalog.
  const hasLiveFrame = frame !== null && !frame.retained;
  const now = usePriceFreshness(hasLiveFrame ? null : chainMarkets);
  const markets = useMemo(() => {
    if (frame && !frame.retained) return frame.rows;
    if (!chainMarkets.length) return EMPTY_MARKETS;
    return chainMarkets.map((row) =>
      isPriceFresh(row, now)
        ? withMarkOpen(row, opens.get(row.symbol) ?? null)
        : { ...row, mark_price: null, change_24h: null },
    );
  }, [frame, chainMarkets, now, opens]);
  const margin = useMarginMode(wallet.address);
  const feeTier = useFeeTier(wallet.address);
  const portfolio = usePortfolioStats();
  useLayoutEffect(() => {
    if (hasLiveFrame) {
      setWatchStale(false);
      setChainMarkets(EMPTY_MARKETS);
      return;
    }
    let active = true;
    function accept(rows: typeof EMPTY_MARKETS) {
      if (!active || !rows.length) return;
      // A partial reply cannot renew or prematurely erase another quote.
      setChainMarkets((previous) => {
        const symbols = new Set(rows.map((row) => row.symbol));
        const missing = previous.filter(
          (row) => !symbols.has(row.symbol) && isPriceFresh(row, Date.now()),
        );
        return missing.length ? [...rows, ...missing] : rows;
      });
    }
    const stop = activePoll(
      async () => {
        try {
          try {
            const { readAuthenticatedFeedMarkets } =
              await import("@paxeer-network/paxeer-backend/nativeFeedMarkets");
            if (!active) return;
            const rows = await readAuthenticatedFeedMarkets();
            if (rows.length) {
              accept(rows);
              return;
            }
          } catch {
            /* Native quotes remain an independent fallback. */
          }
          if (!active) return;
          const { readNativeChainMarkets } =
            await import("@paxeer-network/paxeer-backend/nativeChainMarkets");
          if (!active) return;
          const rows = await readNativeChainMarkets();
          accept(rows);
        } finally {
          if (active) {
            setQuotesPending(false);
            setWatchStale(hasStaleReadings());
          }
        }
      },
      watchStale ? PAUSE_CONFIRM_MS : 10000,
      "now",
    );
    return () => {
      active = false;
      stop();
    };
  }, [hasLiveFrame, watchStale]);
  useLayoutEffect(() => {
    updateNativeSnapshot({ marketCatalog: catalog, markets });
    const symbols = nativeSymbols();
    useMainnetChainsStore.setState({
      data: nativeChains() as any,
      dataOrigin: "broker",
    });
    useTestnetChainsStore.setState({ data: [] });
    useMainTokenStore.setState({ data: nativeTokens() as any });
    useTestTokenStore.setState({ data: [] });
    useSymbolStore.setState({ data: symbols as any });
    const information = Object.fromEntries(
      symbols.map((symbol) => [
        symbol.symbol,
        {
          ...symbol,
          base: symbol.symbol.split("_")[1],
          quote: "USDC",
          type: "PERP",
          name: symbol.symbol,
          base_dp: getPrecisionByNumber(symbol.base_tick),
          quote_dp: symbol.quote_dp,
        },
      ]),
    );
    useAppStore.getState().actions.setSymbolsInfo(information as any);
    useAppStore.getState().actions.setTokensInfo(nativeTokens() as any);
    useAppStore.getState().actions.updateAppStatus("ready", true);
  }, [catalog, markets]);
  useLayoutEffect(() => {
    updateNativeSnapshot({
      address: wallet.address ?? null,
      chainId: wallet.chainId ?? null,
      connected: wallet.isConnected,
      marginMode: margin.data
        ? margin.data.marginMode === 0
          ? "CROSS"
          : "ISOLATED"
        : undefined,
      feeTier: feeTier.view,
      markets,
      positions: portfolio.positions.filter(
        (row) =>
          row.userAddress?.toLowerCase() === wallet.address?.toLowerCase(),
      ),
      totalVaultUsd: portfolio.isLoading ? null : portfolio.totalVaultUsd,
      freeCollateral: portfolio.isAccountLoading
        ? null
        : portfolio.freeCollateral,
      unrealizedPnl: portfolio.isLoading ? null : portfolio.unrealizedPnl,
      maintenanceMarginUsd:
        portfolio.isAccountLoading || portfolio.maintenanceMarginUsd === null
          ? null
          : Number(formatUnits(portfolio.maintenanceMarginUsd, 18)),
    });
    useMarketStore
      .getState()
      .actions.updateMarket(
        nativeMarketRows() as any,
        quotesPending && !hasLiveFrame,
      );
    useApiStatusStore
      .getState()
      .actions.updateApiLoading("positionsAwaited", portfolio.positionsAwaited);
    const state = getNativeSnapshot();
    const app = useAppStore.getState().actions;
    if (wallet.isConnected) {
      const equity = portfolio.isAccountLoading ? null : portfolio.equityUsd;
      const rows = nativePositionRows();
      const totals = nativePositionTotals(rows, equity);
      app.setAccountInfo(nativeAccountInfo() as any);
      app.batchUpdateForPortfolio({
        holding: nativeHoldingRows(),
        totalCollateral: new Decimal(state.totalVaultUsd ?? 0),
        // Wallet USDC is available to order funding, but is not account collateral.
        freeCollateral: new Decimal(state.freeCollateral ?? 0),
        freeCollateralUSDCOnly: new Decimal(state.freeCollateral ?? 0),
        totalValue: equity === null ? null : new Decimal(equity),
        availableBalance: state.freeCollateral ?? 0,
        unsettledPnL: state.unrealizedPnl ?? 0,
        totalUnrealizedROI: totals.unrealPnlROI,
      } as any);
      usePositionStore.getState().actions.setPositions("all", {
        ...POSITION_EMPTY,
        ...totals,
        rows,
        free_collateral: state.freeCollateral ?? 0,
        total_collateral_value: state.totalVaultUsd ?? 0,
      } as any);
      for (const symbol of new Set(rows.map((row) => row.symbol!))) {
        usePositionStore.getState().actions.setPositions(symbol, {
          ...POSITION_EMPTY,
          ...nativePositionTotals(
            rows.filter((row) => row.symbol === symbol),
            equity,
          ),
          rows: rows.filter((row) => row.symbol === symbol),
        } as any);
      }
    } else {
      app.cleanAll();
      usePositionStore.getState().actions.clearAll();
    }
    useMarkPriceStore
      .getState()
      .actions.updateMarkPrice(
        Object.fromEntries(
          markets.flatMap((row) =>
            row.mark_price == null
              ? []
              : [[`PERP_${row.symbol}_USDC`, row.mark_price]],
          ),
        ),
      );
  }, [
    catalog,
    margin.data,
    feeTier.view,
    wallet.address,
    wallet.chainId,
    wallet.isConnected,
    markets,
    quotesPending,
    hasLiveFrame,
    portfolio.equityUsd,
    portfolio.positions,
    portfolio.positionsAwaited,
    portfolio.totalVaultUsd,
    portfolio.freeCollateral,
    portfolio.unrealizedPnl,
    portfolio.isLoading,
    portfolio.isAccountLoading,
    portfolio.maintenanceMarginUsd,
    walletBalanceVersion,
  ]);
  useEffect(() => {
    if (!wallet.address) return;
    let cancelled = false;
    let latest = 0;
    // a refused read keeps the last amount read for this wallet
    let known: Record<string, string> = {};
    const refresh = async () => {
      const request = ++latest;
      const results = await Promise.allSettled(
        Object.values(COLLATERAL_TOKENS).map(
          async (token) =>
            [
              token.symbol,
              formatUnits(
                await getWalletBalance(token.address, wallet.address!),
                token.decimals,
              ),
            ] as const,
        ),
      );
      if (cancelled || request !== latest) return;
      known = Object.fromEntries(
        results.map((result, index) => {
          if (result.status === "fulfilled") return result.value;
          const { symbol } = Object.values(COLLATERAL_TOKENS)[index];
          return [symbol, known[symbol] ?? "0"];
        }),
      );
      updateNativeSnapshot({ walletBalances: known });
      setWalletBalanceVersion((version) => version + 1);
    };
    const stop = activePoll(refresh, 15000);
    window.addEventListener("paxeer-network:transaction", refresh);
    return () => {
      window.removeEventListener("paxeer-network:transaction", refresh);
      cancelled = true;
      stop();
    };
  }, [wallet.address]);
  // One late read, as right after a trade, is not worth a warning.
  const [staleNotice, setStaleNotice] = useState(false);
  useEffect(() => {
    if (!portfolio.positionsStale) {
      setStaleNotice(false);
      return;
    }
    const timer = setTimeout(() => setStaleNotice(true), 5_000);
    return () => clearTimeout(timer);
  }, [portfolio.positionsStale]);
  return staleNotice ? (
    <div
      role="status"
      className="oui-fixed oui-inset-x-0 oui-bottom-20 md:oui-bottom-auto md:oui-top-14 oui-z-50 oui-mx-auto oui-w-fit oui-rounded oui-bg-base-7 oui-px-3 oui-py-2 oui-text-xs oui-text-warning oui-pointer-events-none"
    >
      Positions could not refresh. Portfolio figures may be out of date.
      Retrying…
    </div>
  ) : null;
}
