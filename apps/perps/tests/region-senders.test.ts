import { strict as assert } from "node:assert";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import {
  applyRegion,
  assertAvailable,
  contractAction,
} from "../packages/paxeer-backend/src/region";

const backend = "packages/paxeer-backend/src/";
const transfer = "packages/ui-transfer/src/components/";

// Path, number of sending expressions and the action each can initiate.
// Transport rows forward only the action selected by their caller.
const inventory: Record<string, [number, string]> = {
  [backend + "nativeTrading.ts"]: [1, "wallet-funded open, limit, stop"],
  [backend + "hooks/perps/useAccount.ts"]: [1, "approve, deposit, withdraw"],
  [backend + "hooks/perps/usePosition.ts"]: [
    2,
    "approve, open, add, reduce, close, collateral in/out",
  ],
  [backend + "hooks/perps/usePerpsOrders.ts"]: [
    3,
    "protect, cancel by id or client id",
  ],
  [backend + "hooks/perps/useMarginMode.ts"]: [1, "top up"],
  [backend + "hooks/perps/useVault.ts"]: [1, "approve"],
  [backend + "hooks/spot/useSpotApprovals.ts"]: [1, "approve"],
  [backend + "hooks/spot/useSpotOrders.ts"]: [
    11,
    "market, limit, stop, modify, cancel",
  ],
  [backend + "hooks/perps/regionWrite.ts"]: [1, "checked contract dispatch"],
  [backend + "hooks/perps/useContract.ts"]: [1, "wallet transport"],
  [backend + "core/wallet/embedded/eip1193.ts"]: [2, "embedded transport"],
  [backend + "core/wallet/embedded/sdk/agents.ts"]: [
    3,
    "agent claim and provisioning, freeze/unfreeze",
  ],
  [backend + "core/wallet/embedded/agentPreset.ts"]: [
    6,
    "freeze and edit frozen agent rules, policy and budgets",
  ],
  "packages/portfolio/src/pages/agents/agents.ui.tsx": [
    5,
    "create, claim, freeze/unfreeze, fund, sweep",
  ],
  "packages/hooks/src/paxeer-network/useDeposit.ts": [4, "approve, deposit"],
  [transfer + "depositForm/swap/useSwapDeposit.ts"]: [1, "swap deposit"],
  [transfer + "swap/hooks/useSwap.ts"]: [1, "swap"],
  [transfer + "swap/hooks/useCrossSwap.ts"]: [1, "cross swap"],
  [transfer + "withdrawForm/hooks/useWithdrawAccountId.ts"]: [
    1,
    "transfer to trading account",
  ],
  [transfer + "transferForm/transferForm.script.tsx"]: [
    1,
    "transfer into trading",
  ],
  "packages/core/src/wallet/etherAdapter.ts": [1, "adapter transport"],
  "packages/core/src/wallet/web3Adapter.ts": [1, "adapter transport"],
  "packages/default-evm-adapter/src/walletAdapter.ts": [1, "adapter transport"],
  "packages/default-solana-adapter/src/walletAdapter.ts": [
    1,
    "adapter transport",
  ],
  "packages/default-solana-adapter/src/helper.ts": [1, "adapter transport"],
  "packages/wallet-connector-privy/src/providers/abstractWallet/abstractWalletProvider.tsx":
    [2, "adapter transport"],
  "packages/web3-provider-ethers/src/ethersProvider.ts": [
    3,
    "adapter transport",
  ],
};

test("every wallet sender has an action and a reviewed call count", () => {
  const found: Record<string, number> = {};
  for (const path of globSync([
    "apps/web/src/**/*.{ts,tsx}",
    "packages/*/src/**/*.{ts,tsx}",
  ])) {
    if (/\.test\.|\.stories\.|\.d\.ts$|__tests__/.test(path)) continue;
    const source = readFileSync(path, "utf8");
    if (
      !/writeContract|sendTransaction|sendRawTransaction|signTransaction|sendCalls|client\.|this\.(claim|freeze)|assetsManager\.|transfer\s*\(/.test(
        source,
      )
    )
      continue;
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
    const names = new Set([
      "writeContract",
      "sendTransaction",
      "sendRawTransaction",
      "signTransaction",
      "sendCalls",
    ]);
    function visit(node: ts.Node) {
      if (
        ts.isImportSpecifier(node) &&
        names.has(node.propertyName?.text ?? node.name.text)
      )
        names.add(node.name.text);
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(file);
        const name = callee.split(".").at(-1)!;
        if (
          names.has(name) ||
          /^(client\.(create|claim|fund|sweep|freeze|policy|addRule|deleteRule|addBudget|deleteBudget)|this\.(claim|freeze)|account\.assetsManager\.(approve|deposit|depositNativeToken)|transfer)$/.test(
            callee,
          ) ||
          (name === "request" &&
            /["'](eth_send(Raw)?Transaction|eth_signTransaction|wallet_sendCalls)["']/.test(
              node.getText(file),
            ))
        ) {
          found[path] = (found[path] ?? 0) + 1;
          if (callee === "writeContract")
            assert.match(
              source,
              /import \{ writeContract \} from ".*regionWrite"/,
              path,
            );
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  assert.deepEqual(
    found,
    Object.fromEntries(
      Object.entries(inventory).map(([path, [count]]) => [path, count]),
    ),
  );
});

test("only exits, protection and explicit contract reductions are allowed", () => {
  const exits = [
    "closePositionWithParams",
    "setPositionTpSl",
    "withdraw",
    "removeCollateral",
    "cancelOrder",
    "cancelByCloid",
    "cancelLimitOrder",
    "cancelStopLimitOrder",
    "cancelStopLossOrder",
  ];
  const blocked = [
    "approve",
    "deposit",
    "addCollateral",
    "topUpPosition",
    "openPosition",
    "placeLimitOrder",
    "placeStopLimitOrder",
    "placeOrder",
    "marketBuy",
    "marketSell",
    "modifyLimitOrder",
    "swapExactInNative",
    "unrecognized",
  ];
  try {
    for (const place of ["restricted", "unknown", "open"] as const) {
      applyRegion(place);
      const restricted = place !== "open";
      const regionReason =
        place === "unknown"
          ? "Location unavailable"
          : "Not available in your region";
      for (const functionName of [...blocked, ...exits]) {
        const run = () => assertAvailable(contractAction({ functionName }));
        if (restricted && blocked.includes(functionName))
          assert.throws(run, { message: regionReason });
        else run();
      }
      for (const reduceOnly of [true, false, 1, "true", undefined]) {
        const run = () =>
          assertAvailable(
            contractAction({
              functionName: "placeOrder",
              args: [{ reduceOnly }],
            }),
          );
        if (restricted && reduceOnly !== true)
          assert.throws(run, { message: regionReason });
        else run();
      }
    }
  } finally {
    applyRegion("open");
  }
});
