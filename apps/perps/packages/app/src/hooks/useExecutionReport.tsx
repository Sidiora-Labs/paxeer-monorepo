/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef } from "react";
import {
  useSymbolsInfo,
  useEventEmitter,
  useDebouncedCallback,
  useAllBrokers,
  formatSymbolWithBroker,
} from "@paxeer-network/hooks";
import { OrderStatus } from "@paxeer-network/types";
import { cue, toast } from "@paxeer-network/ui";
import { getOrderExecutionReportMsg } from "./getOrderExecutionReportMsg";

export const PAXEER_NETWORK_ORDER_SOUND_ALERT_KEY =
  "paxeerNetwork_order_sound_alert";
export const PAXEER_NETWORK_ORDER_SOUND_OPTION_KEY =
  "paxeerNetwork_order_sound_option";

// Fills that arrive less than a second apart, of one order or of several,
// are one settlement and get one sound.
const FILL_SOUND_GAP_MS = 1000;
let lastFillAt = -Infinity;

const playFilled = () => {
  if (typeof document === "undefined" || document.visibilityState !== "visible")
    return;
  const now = Date.now();
  const quiet = now - lastFillAt >= FILL_SOUND_GAP_MS;
  lastFillAt = now;
  if (quiet) cue("sent");
};

export const useExecutionReport = () => {
  const ee = useEventEmitter();

  const symbolsInfo = useSymbolsInfo();
  const symbolsInfoRef = useRef({});

  const [brokers] = useAllBrokers();
  const brokersRef = useRef<Record<string, string> | undefined>(undefined);

  useEffect(() => {
    symbolsInfoRef.current = symbolsInfo;
  }, [symbolsInfo]);

  useEffect(() => {
    brokersRef.current = brokers;
  }, [brokers]);

  const handler = useDebouncedCallback((data: any) => {
    const showToast = (data: any) => {
      const displaySymbol = formatSymbolWithBroker(
        data.symbol,
        symbolsInfoRef.current,
        brokersRef.current,
      );
      const { title, msg, status } = getOrderExecutionReportMsg(
        data,
        symbolsInfoRef.current,
        displaySymbol,
      );
      const isFilled =
        status === OrderStatus.FILLED || status === OrderStatus.PARTIAL_FILLED;
      if (isFilled) {
        playFilled();
      }
      // only show latest msg for same order type
      const orderType = data.algo_type || data.type;
      if (title && msg) {
        toast.success(
          <div>
            {title}
            <br />
            <div className="paxeer-network-text-white/[0.54] paxeer-network-text-xs">
              {msg}
            </div>
          </div>,
          { id: orderType },
        );
      }
    };
    showToast(data);
  }, 100);

  useEffect(() => {
    ee.on("orders:changed", handler);
    return () => {
      ee.off("orders:changed", handler);
      handler.cancel();
    };
  }, [ee, handler]);
};
