import { receiveMarkWindows } from "../../core/perps/markWindow";
import { MARKET_DATA_URL } from "../../core/feeds";
import {
  inferMarketPriceStatus,
  type MarketPriceStatus,
} from "../../core/perps/marketPriceStatus";

export function startMarketPriceReader(
  observe: (rows: (MarketPriceStatus & { symbol: string })[]) => void,
  nextDelay: (elapsed: number, valid: boolean) => number,
) {
  let poll: ReturnType<typeof setTimeout> | undefined;
  let pending: AbortController | undefined;

  async function read() {
    if (pending || document.hidden) return;
    const controller = new AbortController();
    pending = controller;
    const start = performance.now();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    let valid = false;
    try {
      const response = await fetch(`${MARKET_DATA_URL}/markets`, {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) return;
      const body = await response.json();
      if (controller.signal.aborted || body?.success === false) return;
      const rows = Array.isArray(body) ? body : (body?.markets ?? body?.data);
      if (Array.isArray(rows)) receiveMarkWindows(rows, "market");
      const statuses = inferMarketPriceStatus(rows);
      if (!statuses.size) return;
      valid = true;
      observe(
        Array.from(statuses, ([symbol, status]) => ({ symbol, ...status })),
      );
    } catch {
      // Only a new, valid answer can change a pause.
    } finally {
      clearTimeout(timeout);
      if (pending === controller) {
        pending = undefined;
        poll = setTimeout(read, nextDelay(performance.now() - start, valid));
      }
    }
  }

  function stop() {
    clearTimeout(poll);
    pending?.abort();
    pending = undefined;
  }
  function visibilityChanged() {
    clearTimeout(poll);
    if (document.hidden) stop();
    else void read();
  }
  document.addEventListener("visibilitychange", visibilityChanged);
  void read();
  return () => {
    document.removeEventListener("visibilitychange", visibilityChanged);
    stop();
  };
}
