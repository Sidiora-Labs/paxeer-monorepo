import { PerpsDatafeed } from "@paxeer-network/paxeer-backend/core/datafeed/perps";
import type { DatafeedOptions as AbstractDatafeedOptions } from "./abstract-datafeed";
import type { PerpsDatafeedOptions } from "@paxeer-network/paxeer-backend/core/datafeed/perps";
export type DatafeedOptions = AbstractDatafeedOptions & PerpsDatafeedOptions;
/** Native paxeer-network candles and live bars; widget markup and controls are unchanged. */
export class Datafeed extends PerpsDatafeed {
  constructor(_apiUrl: string, _ws: unknown, _options?: DatafeedOptions) {
    super(_options);
  }
  resolveSymbol(
    name: string,
    onResolve: Parameters<PerpsDatafeed["resolveSymbol"]>[1],
    onError: Parameters<PerpsDatafeed["resolveSymbol"]>[2],
  ) {
    super.resolveSymbol(
      name
        .replace(/^.*:/, "")
        .replace(/^PERP_/, "")
        .replace(/_USDC$/, ""),
      onResolve,
      onError,
    );
  }
}
