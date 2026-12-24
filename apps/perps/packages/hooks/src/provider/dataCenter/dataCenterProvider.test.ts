import { TRANSACTION_REFRESH_DELAYS_MS } from "./transactionRefresh";

test("retries transaction-backed data refreshes for indexer lag", () => {
  expect(TRANSACTION_REFRESH_DELAYS_MS).toEqual([2_000, 6_000]);
});
