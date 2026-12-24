import { useEffect, useMemo, useRef, type PropsWithChildren } from "react";
import { useSWRConfig } from "swr";
import {
  DataCenterContext,
  type DataCenterContextState,
  type getKeyFunction,
} from "./dataCenterContext";
import { NativeRuntime } from "../../native/NativeRuntime";
import { TRANSACTION_REFRESH_DELAYS_MS } from "./transactionRefresh";
export function DataCenterProvider({ children }: PropsWithChildren) {
  const { mutate } = useSWRConfig();
  const handlers = useRef(new Map<string, getKeyFunction>());
  useEffect(() => {
    const refreshTimers = new Set<number>();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      for (const handler of handlers.current.values()) {
        const key = handler(0, null);
        if (key) void mutate(key);
      }
      void mutate(
        (key) =>
          typeof key === "string" &&
          /\/(?:orders|algo\/orders|trades|asset\/history|positions|position_history|liquidations)(?:\?|$)/.test(
            key,
          ),
      );
    };
    const timer = setInterval(refresh, 15_000);
    const refreshAfterTransaction = () => {
      refresh();
      for (const delay of TRANSACTION_REFRESH_DELAYS_MS) {
        const timer = window.setTimeout(() => {
          refreshTimers.delete(timer);
          refresh();
        }, delay);
        refreshTimers.add(timer);
      }
    };
    window.addEventListener(
      "paxeer-network:transaction",
      refreshAfterTransaction,
    );
    return () => {
      clearInterval(timer);
      for (const refreshTimer of refreshTimers) {
        window.clearTimeout(refreshTimer);
      }
      refreshTimers.clear();
      window.removeEventListener(
        "paxeer-network:transaction",
        refreshAfterTransaction,
      );
    };
  }, [mutate]);
  const value = useMemo<DataCenterContextState>(
    () => ({
      registerKeyHandler: (key, handler) => handlers.current.set(key, handler),
      unregisterKeyHandler: (key) => {
        handlers.current.delete(key);
      },
    }),
    [],
  );
  return (
    <DataCenterContext.Provider value={value}>
      <NativeRuntime />
      {children}
    </DataCenterContext.Provider>
  );
}
