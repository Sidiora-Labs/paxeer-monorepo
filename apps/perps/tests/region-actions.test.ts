import { strict as assert } from "node:assert";
import test from "node:test";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";
import {
  applyRegion,
  contractAction,
  regionBlocks,
} from "../packages/paxeer-backend/src/region";

const refused = [
  "addSize",
  "openPosition",
  "placeLimitOrder",
  "placeStopLimitOrder",
  "deposit",
  "addCollateral",
  "topUpPosition",
  // Administrative writes have no visitor permission.
  "createVault",
  "liquidate",
];
const permitted = [
  "closePosition",
  "closePositionWithParams",
  "partialClose",
  "setPositionTpSl",
  "placeStopLossOrder",
  "placeTakeProfitOrder",
  "cancelOrder",
  "cancelByCloid",
  "removeCollateral",
  "withdraw",
  "emergencyWithdraw",
  "transferMargin",
  "transferCollateral",
  "setMarginMode",
  "executeOrder",
];

test("every perpetuals write has an explicit decision", () => {
  const writes = PerpsPrecompileABI.flatMap((entry) =>
    entry.type === "function" &&
    ["nonpayable", "payable"].includes(entry.stateMutability)
      ? [entry.name]
      : [],
  );
  assert.deepEqual(
    writes.sort(),
    [...permitted, ...refused, "placeOrder"].sort(),
  );
});

test("only an explicit reduction can place a new perpetuals order", () => {
  applyRegion("restricted");
  try {
    const blocked = (functionName: string, args?: readonly unknown[]) =>
      regionBlocks(contractAction({ functionName, args }));
    const failures = [
      ...permitted.filter((name) => blocked(name)),
      ...[
        ...refused,
        "unknown",
        "approve",
        "marketBuy",
        "placeLimitBuy",
        "placeStopLimitBuy",
      ].filter((name) => !blocked(name, [{ reduceOnly: true }])),
      ...[
        "marketSell",
        "placeLimitSell",
        "placeStopLimitSell",
        "placeStopLoss",
      ].filter((name) => blocked(name, ["token", "quote", 1n])),
    ];
    assert.deepEqual(failures, []);
    const native = { functionName: "swapExactInNative", args: ["quote", 1n, 1n] };
    assert.equal(regionBlocks(contractAction(native)), true);
    assert.equal(regionBlocks(contractAction({ ...native, value: 1n })), false);
    assert.equal(blocked("placeOrder", [{ reduceOnly: true }]), false);
    for (const args of [
      [],
      [null],
      [{}],
      [{ reduceOnly: false }],
      [{ reduceOnly: 1 }],
    ])
      assert.equal(blocked("placeOrder", args), true);
  } finally {
    applyRegion("open");
  }
  for (const functionName of [...refused, ...permitted, "unknown"])
    assert.equal(regionBlocks(contractAction({ functionName })), false);
});

test("approval belongs only to the matching sale", () => {
  const sale = {
    functionName: "marketSell",
    address: "market",
    args: ["token", "quote", 10n],
  };
  const approval = {
    functionName: "approve",
    address: "token",
    args: ["market", 10n],
  };
  assert.equal(contractAction(approval, sale), "sell");
  assert.equal(contractAction(approval), "deposit");
  for (const other of [
    { ...sale, functionName: "marketBuy" },
    { ...sale, functionName: "deposit" },
    { ...sale, address: "limit" },
    { ...sale, args: ["quote", "token", 10n] },
    { ...sale, args: ["token", "quote", 9n] },
  ])
    assert.equal(contractAction(approval, other), "deposit");
});
