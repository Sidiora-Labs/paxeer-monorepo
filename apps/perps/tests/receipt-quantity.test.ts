import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, getAbiItem } from "viem";

process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??= "https://gateway.test";

const owner = "0x0000000000000000000000000000000000000002" as const;
const other = "0x0000000000000000000000000000000000000003" as const;
const lot = 10n ** 18n;

async function receiptQuantity() {
  const module = await import("../packages/paxeer-backend/src/nativeTrading");
  return module.receiptQuantity;
}

async function eventLog(
  eventName: "Fill" | "PositionOpened" | "PositionClosed",
  args: any,
) {
  const { PerpsPrecompileABI } =
    await import("../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile");
  const event = getAbiItem({ abi: PerpsPrecompileABI, name: eventName }) as any;
  const topics = encodeEventTopics({
    abi: PerpsPrecompileABI,
    eventName,
    args,
  });
  const nonIndexed = event.inputs.filter((input: any) => !input.indexed);
  return {
    topics,
    data: encodeAbiParameters(
      nonIndexed,
      nonIndexed.map((input: any) => args[input.name]),
    ),
  };
}

test("receipt quantity sums only this user's taker fills", async () => {
  const fill = await eventLog("Fill", {
    marketId: 1n,
    makerOrderId: 2n,
    takerOrderId: 3n,
    maker: other,
    taker: owner,
    takerIsLong: true,
    price: 2n * 10n ** 18n,
    sizeUsd: 2n * 10n ** 18n,
    makerFeeUsd: 0n,
    takerFeeUsd: 0n,
  });
  const secondFill = await eventLog("Fill", {
    marketId: 1n,
    makerOrderId: 6n,
    takerOrderId: 7n,
    maker: other,
    taker: owner,
    takerIsLong: true,
    price: 2n * 10n ** 18n,
    sizeUsd: 2n * 10n ** 18n,
    makerFeeUsd: 0n,
    takerFeeUsd: 0n,
  });
  const unrelated = await eventLog("Fill", {
    marketId: 1n,
    makerOrderId: 4n,
    takerOrderId: 5n,
    maker: other,
    taker: other,
    takerIsLong: true,
    price: 2n * 10n ** 18n,
    sizeUsd: 99n * 10n ** 18n,
    makerFeeUsd: 0n,
    takerFeeUsd: 0n,
  });
  const result = (await receiptQuantity())(
    { logs: [{ ...fill }, { ...secondFill }, { ...unrelated }] },
    owner,
    lot,
  );
  assert.deepEqual(result, { known: true, quantity: "2" });
});

test("receipt quantity uses position events for full and partial closes", async () => {
  const opened = await eventLog("PositionOpened", {
    positionId: 1n,
    user: owner,
    marketId: 1n,
    isLong: true,
    sizeUsd: 10n * 10n ** 18n,
    leverage: 3n * 10n ** 18n,
    entryPrice: 2n * 10n ** 18n,
    collateralToken: other,
    collateralAmount: 1n,
  });
  const result = (await receiptQuantity())({ logs: [opened] }, owner, lot);
  assert.deepEqual(result, { known: true, quantity: "5" });
  const closed = await eventLog("PositionClosed", {
    positionId: 1n,
    user: owner,
    marketId: 1n,
    closedSizeUsd: 4n * 10n ** 18n,
    exitPrice: 2n * 10n ** 18n,
    realizedPnl: 0n,
    isFullClose: false,
  });
  assert.deepEqual((await receiptQuantity())({ logs: [closed] }, owner, lot), {
    known: true,
    quantity: "2",
  });
  assert.deepEqual((await receiptQuantity())({ logs: [] }, owner, lot), {
    known: true,
    quantity: "0",
  });
  assert.deepEqual((await receiptQuantity())({}, owner, lot), {
    known: false,
    quantity: null,
  });
});
