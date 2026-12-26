import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { Window } from "happy-dom";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

const previousGateway = process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??= "https://app.hyperpax.xyz";
const require = createRequire(import.meta.url);
const documentRuntime = new Window();
const previousStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  "localStorage",
);
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: documentRuntime.localStorage,
});
const previousReact = Object.getOwnPropertyDescriptor(globalThis, "React");
Object.defineProperty(globalThis, "React", {
  configurable: true,
  value: React,
});
const {
  Account,
  DefaultConfigStore,
  LocalStorageStore,
  SimpleDI,
}: typeof import("../packages/core/src") = require("../packages/core/src");
const {
  BaseSigner,
}: typeof import("../packages/core/src/signer") = require("../packages/core/src/signer");
const {
  PaxeerNetworkProvider,
  swr,
  useSubAccountMutation,
}: typeof import("../packages/hooks/src") = require("../packages/hooks/src");
const {
  AccountStatusEnum,
}: typeof import("../packages/types/src") = require("../packages/types/src");
const {
  DefaultEVMWalletAdapter,
}: typeof import("../packages/default-evm-adapter/src") = require("../packages/default-evm-adapter/src");
const {
  EthersProvider,
}: typeof import("../packages/web3-provider-ethers/src") = require("../packages/web3-provider-ethers/src");
const {
  getNativeSnapshot,
  updateNativeSnapshot,
}: typeof import("../packages/paxeer-backend/src/runtime") = require("../packages/paxeer-backend/src/runtime");

type RouteAnswer = {
  success: boolean;
  data: { leverage: number };
  timestamp: number;
};

async function mountSubAccountWrite(route: string, method: "POST" | "PUT") {
  const configStore = new DefaultConfigStore({ networkId: "mainnet" });
  const keyStore = new LocalStorageStore("mainnet");
  assert.equal(keyStore.getPaxeerNetworkKey(), null);
  const walletAdapters = [new DefaultEVMWalletAdapter(new EthersProvider())];
  const account = new Account(configStore, keyStore, walletAdapters);
  Object.assign(account.stateValue, {
    status: AccountStatusEnum.EnableTrading,
    accountId: "sub-account",
    mainAccountId: "main-account",
    subAccountId: "sub-account",
  });
  const previousAccount = SimpleDI.get<Account>("account");
  SimpleDI.registerByName("account", account);
  const originalSign = BaseSigner.prototype.sign;
  const originalSignText = BaseSigner.prototype.signText;
  const calls = { sign: 0, signText: 0 };
  BaseSigner.prototype.sign = function (...args) {
    calls.sign += 1;
    return originalSign.apply(this, args);
  };
  BaseSigner.prototype.signText = function (...args) {
    calls.signText += 1;
    return originalSignText.apply(this, args);
  };
  const cache = new Map();
  const config = { provider: () => cache };
  const context = {
    configStore,
    keyStore,
    walletAdapters,
    networkId: "mainnet" as const,
  };
  let pair: ReturnType<typeof useSubAccountMutation<RouteAnswer, Error>>;
  let root: ReactTestRenderer | undefined;

  function WriteProbe() {
    pair = useSubAccountMutation<RouteAnswer, Error>(route, method, {
      accountId: "sub-account",
    });
    void pair[1].data;
    void pair[1].error;
    void pair[1].isMutating;
    return null;
  }

  async function close() {
    try {
      await act(async () => root?.unmount());
    } finally {
      BaseSigner.prototype.sign = originalSign;
      BaseSigner.prototype.signText = originalSignText;
      SimpleDI.registerByName("account", previousAccount);
    }
  }

  try {
    await act(async () => {
      root = create(
        React.createElement(
          swr.SWRConfig,
          { value: config },
          React.createElement(
            PaxeerNetworkProvider,
            { value: context },
            React.createElement(WriteProbe),
          ),
        ),
      );
    });
    return {
      get pair() {
        return pair;
      },
      calls,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function aWriteOfASubAccountAsksNoRequestKey() {
  const mounted = await mountSubAccountWrite("/v1/algo/order", "POST");
  try {
    await act(async () => {
      await assert.rejects(
        mounted.pair[0]({ symbol: "PERP_ETH_USDC" }),
        (error: Error) => {
          assert.match(
            error.message,
            /^This operation is not available from the configured Paxeer service/,
          );
          assert.ok(error.message.includes("/v1/algo/order"));
          assert.notEqual(error.message, "paxeerNetworkKeyPair is not defined");
          return true;
        },
      );
    });
    assert.equal(mounted.pair[1].isMutating, false);
    assert.equal(mounted.calls.sign, 0);
    assert.equal(mounted.calls.signText, 0);
  } finally {
    await mounted.close();
  }
}

async function aCloseOrderOfASubAccountReachesTheOrderRoute() {
  const original = getNativeSnapshot();
  const mounted = await mountSubAccountWrite("/v1/order", "POST");
  try {
    updateNativeSnapshot({ address: null });
    await act(async () => {
      await assert.rejects(
        mounted.pair[0]({
          symbol: "PERP_ETH_USDC",
          order_type: "MARKET",
          side: "SELL",
          order_quantity: 1,
          reduce_only: true,
          native_position_id: 7,
          native_close_all: true,
        }),
        { message: "Connect your Paxeer wallet before trading." },
      );
    });
    assert.equal(mounted.calls.sign, 0);
    assert.equal(mounted.calls.signText, 0);
  } finally {
    updateNativeSnapshot(original);
    await mounted.close();
  }
}

async function aWriteKeepsItsMethodAndItsQuery() {
  const mounted = await mountSubAccountWrite("/v1/order", "PUT");
  try {
    await act(async () => {
      await assert.rejects(
        mounted.pair[0]({ order_quantity: 1 }, { order_id: 9 }),
        (error: Error) => {
          assert.match(
            error.message,
            /^This operation is not available from the configured Paxeer service/,
          );
          assert.ok(error.message.includes("PUT"));
          assert.ok(error.message.includes("/v1/order"));
          return true;
        },
      );
    });
    assert.equal(mounted.calls.sign, 0);
    assert.equal(mounted.calls.signText, 0);
  } finally {
    await mounted.close();
  }
}

async function aWriteThatTheRouteAnswersGivesItsAnswer() {
  const original = getNativeSnapshot();
  const mounted = await mountSubAccountWrite("/v1/client/leverage", "POST");
  try {
    let answer: RouteAnswer | undefined;
    await act(async () => {
      answer = await mounted.pair[0](
        { symbol: "PERP_ETH_USDC", leverage: 3 },
        undefined,
        { accountId: "sub-account" },
      );
    });
    assert.ok(answer);
    assert.equal(answer.success, true);
    assert.equal(answer.data.leverage, 3);
    assert.equal(getNativeSnapshot().leverage.PERP_ETH_USDC, 3);
    assert.strictEqual(mounted.pair[1].data, answer);
    assert.equal(mounted.calls.sign, 0);
    assert.equal(mounted.calls.signText, 0);
  } finally {
    updateNativeSnapshot(original);
    await mounted.close();
  }
}

function theWriteOfASubAccountNamesNoSigner() {
  const source = readFileSync(
    new URL(
      "../packages/hooks/src/subAccount/useSubAccountMutation.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /\b(?:signer|getTimestamp|SignedMessagePayload|MessageFactor)\b/,
  );
  assert.ok(!source.includes("paxeer-network-account-id"));
  assert.match(source, /\bmutate\s*\(/);
}

function theCloseOfAPositionKeepsItsIdAndItsWholeFlag() {
  for (const paths of [
    [
      "../packages/hooks/src/next/positions/usePositionClose.ts",
      "../packages/hooks/src/next/positions/positionCloseRequest.ts",
    ],
    [
      "../packages/ui-positions/src/components/closeAllPositions/closeAllPositions.script.tsx",
    ],
  ]) {
    const source = paths
      .map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
      .join("\n");
    assert.match(source, /\bnative_position_id\b/);
    assert.match(source, /\bnative_close_all\b/);
    assert.match(source, /\buseSubAccountMutation\s*\(/);
  }
}

test(aWriteOfASubAccountAsksNoRequestKey);
test(aCloseOrderOfASubAccountReachesTheOrderRoute);
test(aWriteKeepsItsMethodAndItsQuery);
test(aWriteThatTheRouteAnswersGivesItsAnswer);
test(theWriteOfASubAccountNamesNoSigner);
test(theCloseOfAPositionKeepsItsIdAndItsWholeFlag);
test.after(async () => {
  if (previousGateway === undefined)
    delete process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
  else process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = previousGateway;
  await documentRuntime.happyDOM.close();
  if (previousStorage)
    Object.defineProperty(globalThis, "localStorage", previousStorage);
  else Reflect.deleteProperty(globalThis, "localStorage");
  if (previousReact) Object.defineProperty(globalThis, "React", previousReact);
  else Reflect.deleteProperty(globalThis, "React");
});
