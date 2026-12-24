type TickerMarkPriceSources = {
  globalMarkPrice?: number;
  streamFresh: boolean;
  streamMarkPrice?: number;
  restMarkPrice?: number;
};

/** Keep stream marks authoritative while fresh, then recover from REST. */
export const resolveTickerMarkPrice = ({
  globalMarkPrice,
  streamFresh,
  streamMarkPrice,
  restMarkPrice,
}: TickerMarkPriceSources) => {
  if (Number.isFinite(globalMarkPrice)) return globalMarkPrice;
  if (streamFresh && Number.isFinite(streamMarkPrice)) return streamMarkPrice;
  if (Number.isFinite(restMarkPrice)) return restMarkPrice;
  return globalMarkPrice ?? streamMarkPrice;
};
