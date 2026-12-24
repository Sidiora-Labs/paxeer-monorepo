import assert from "node:assert/strict";
import test from "node:test";
import { updateNativeSnapshot } from "../packages/paxeer-backend/src/runtime";

process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "http://127.0.0.1:3765";
updateNativeSnapshot({
  address: "0x000000000000000000000000000000000000bEEF",
  connected: true,
});

test("vault history separates deposits and withdrawals before filtering and paging", async (t) => {
  const { nativeRequest } =
    await import("../packages/paxeer-backend/src/nativeClient");
  const vaultEvents = [
    "deposited",
    "withdrawn",
    "transferred_out",
    "transferred_in",
    "deposited",
  ].map((eventType, id) => ({
    eventType,
    id,
    amount: "125000000",
    blockTimestamp: 10 - id,
    tokenAddress: "0x85FcD13735F4309833A503EE804ea32395851479",
  }));
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { vaultEvents } }),
  );
  const history = async (query: string) =>
    (await nativeRequest("/v1/asset/history?" + query)).data;
  const deposits = await history("side=DEPOSIT&size=1&page=2");
  assert.equal(deposits.meta.total, 2);
  assert.equal(deposits.rows.length, 1);
  assert.equal(deposits.rows[0].id, 4);
  assert.equal(deposits.rows[0].amount, 125);
  assert.equal(deposits.rows[0].chain_id, 125);
  assert.equal((await history("side=WITHDRAW")).rows[0].chain_id, 125);
  assert.deepEqual(
    (await history("side=WITHDRAW")).rows.map((row: { id: number }) => row.id),
    [1],
  );
  assert.equal((await history("start_t=6000&end_t=9000")).meta.total, 2);
  assert.equal((await history("status=PENDING_REBALANCE")).rows.length, 0);
});

const orders = ["active", "active", "filled", "cancelled"].map((status, i) => ({
  status,
  orderId: String(i + 1),
  marketId: 0,
  isLong: i % 2 === 0,
  orderType: 0,
  orderTypeName: "limit",
  sizeUsd: "1000000000000000000000",
  triggerPrice: "50000000000000000000000",
  remainingSize: ["600000000000000000000", "1000000000000000000000", "0", "0"][
    i
  ],
  filledBase: [
    "8000000000000000",
    "0",
    "20000000000000000",
    "8000000000000000",
  ][i],
  placedAt: 10 - i,
}));
test("active fills are partial, terminal states survive and pending includes both open states", async (t) => {
  const { nativeRequest } =
    await import("../packages/paxeer-backend/src/nativeClient");
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { orders } }),
  );
  const partial = (await nativeRequest("/v1/orders?status=PARTIAL_FILLED"))
    .data;
  assert.equal(partial.meta.total, 1);
  assert.equal(partial.rows[0].total_executed_quantity, 0.008);
  assert.equal(partial.rows[0].quantity, 0.02);
  const pending = (await nativeRequest("/v1/orders?status=INCOMPLETE")).data;
  assert.deepEqual(
    pending.rows.map((r: { status: string }) => r.status),
    ["PARTIAL_FILLED", "NEW"],
  );
});

test("side and inclusive placement dates restrict order rows before paging", async (t) => {
  const { nativeRequest } =
    await import("../packages/paxeer-backend/src/nativeClient");
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { orders } }),
  );
  const sells = (await nativeRequest("/v1/orders?side=SELL&page=2&size=1"))
    .data;
  assert.equal(sells.meta.total, 2);
  assert.equal(sells.rows[0].order_id, "4");
  const dated = (
    await nativeRequest("/v1/orders?side=BUY&start_t=7000&end_t=8000")
  ).data;
  assert.equal(dated.meta.total, 1);
  assert.equal(dated.rows[0].order_id, "3");
});

test("settled funding preserves paid and received amounts and never invents rates", async (t) => {
  const { nativeRequest } =
    await import("../packages/paxeer-backend/src/nativeClient");
  const fundingPayments = ["-2000000000000000000", "3000000000000000000"].map(
    (fundingPaymentUsd, i) => ({
      marketId: 0,
      id: i,
      blockTimestamp: 10 - i,
      fundingPaymentUsd,
    }),
  );
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { fundingPayments } }),
  );
  const history = (
    await nativeRequest("/v1/funding_fee/history?symbol=PERP_BTC_USDC")
  ).data;
  assert.equal(history.meta.total, 2);
  assert.equal(history.rows[0].payment_type, "Pay");
  assert.equal(history.rows[0].funding_fee, 2);
  assert.equal(history.rows[1].payment_type, "Receive");
  assert.equal(history.rows[1].funding_fee, -3);
  assert.equal(history.rows[0].funding_rate, undefined);
  assert.equal(
    (await nativeRequest("/v1/funding_fee/history?end_t=9000")).data.meta.total,
    1,
  );
});

test("transfer history selects the wallet side before paging without inventing a counterparty", async (t) => {
  const { nativeRequest } =
    await import("../packages/paxeer-backend/src/nativeClient");
  const vaultEvents = [
    "transferred_out",
    "deposited",
    "transferred_in",
    "transferred_out",
  ].map((eventType, id) => ({
    eventType,
    id,
    amount: "1250000",
    blockTimestamp: 10 - id,
    tokenAddress: "0x85FcD13735F4309833A503EE804ea32395851479",
  }));
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { vaultEvents } }),
  );
  const history = async (query: string) =>
    (await nativeRequest("/v1/internal_transfer_history?" + query)).data;
  const outgoing = await history("side=OUT&page=2&size=1");
  assert.equal(outgoing.meta.total, 2);
  assert.equal(outgoing.rows[0].id, 3);
  assert.equal(outgoing.rows[0].amount, 1.25);
  assert.equal(outgoing.rows[0].updated_time, 7000);
  assert.equal(outgoing.rows[0].to_account_id, "");
  const incoming = await history("side=IN");
  assert.equal(incoming.meta.total, 1);
  assert.equal(
    incoming.rows[0].to_account_id,
    outgoing.rows[0].from_account_id,
  );
  assert.equal(incoming.rows[0].status, "COMPLETED");
  assert.equal((await history("side=OUT&start_t=8000")).meta.total, 1);
});

test("closed positions retain signed realized results and filter by market", async (t) => {
  const { nativeRequest } =
    await import("../packages/paxeer-backend/src/nativeClient");
  const position = {
    positionId: "2",
    marketId: 1,
    isLong: true,
    entryPrice: "1000000000000000000000",
    exitPrice: "950000000000000000000",
    sizeBase: "1000000000000000000",
    realizedPnl: "-100000000000000000000",
    leverage: "2000000000000000000",
    openedAt: "10",
    closedAt: "20",
  };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: { positions: [position, { ...position, marketId: 0 }] },
    }),
  );
  const { rows } = (
    await nativeRequest("/v1/position_history?symbol=PERP_ETH_USDC")
  ).data;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].realized_pnl, -100);
  assert.equal(rows[0].avg_close_price, 950);
  assert.equal(rows[0].closed_position_qty, 1);
  assert.equal(rows[0].close_timestamp, 20000);
  assert.equal(rows[0].trading_fee, undefined);
});

test("liquidations filter before paging without inventing margin or fee rates", async (t) => {
  const { nativeRequest } =
    await import("../packages/paxeer-backend/src/nativeClient");
  const event = {
    id: "509",
    marketId: 1,
    price: "510000000000000000000",
    penalty: "5000000000000000000",
    blockTimestamp: "20",
  };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: {
        liquidations: [
          { ...event, marketId: 0 },
          event,
          { ...event, blockTimestamp: "10" },
        ],
      },
    }),
  );
  const data = (
    await nativeRequest(
      "/v1/liquidations?size=1&start_t=20000&symbol=PERP_ETH_USDC",
    )
  ).data;
  assert.equal(data.meta.total, 1);
  assert.equal(data.rows[0].liquidation_id, "509");
  assert.equal(data.rows[0].positions_by_perp[0].mark_price, 510);
  assert.equal(data.rows[0].positions_by_perp[0].abs_liquidation_fee, 5);
  assert.equal(data.rows[0].margin_ratio, undefined);
});

test("failed orders appear under rejected with the venue explanation", async (t) => {
  const { nativeRequest } =
    await import("../packages/paxeer-backend/src/nativeClient");
  const failed = {
    ...orders[1],
    status: "failed",
    failureReason: "Insufficient margin",
  };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { orders: [orders[0], failed] } }),
  );
  const { rows } = (await nativeRequest("/v1/orders?status=REJECTED")).data;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "REJECTED");
  assert.equal(rows[0].failureReason, "Insufficient margin");
});
