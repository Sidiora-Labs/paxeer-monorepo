export const PAXEER_BLOCK_MS = 440;

export const chainTiming = {
  pollingInterval: PAXEER_BLOCK_MS,
  cacheTime: 0,
} as const;

// Keep replacement detection, but never spend multiple blocks retrying a
// transaction lookup before the next head can trigger a receipt check.
export const receiptTiming = {
  confirmations: 1,
  pollingInterval: PAXEER_BLOCK_MS,
  retryCount: 1,
  retryDelay: 100,
} as const;
