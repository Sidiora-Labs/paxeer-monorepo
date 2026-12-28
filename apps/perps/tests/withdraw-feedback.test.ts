import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import React from "react";
import { encodeErrorResult } from "viem";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { transfer } from "../packages/i18n/src/locale/module/transfer";
import {
  SubmissionPreflightError,
  WalletSendTimeoutError,
} from "../packages/paxeer-backend/src/core/errors/submission";
import { errorMessageForDisplay } from "../packages/paxeer-backend/src/core/errors/classify";

Object.assign(globalThis, { React });
const load = createRequire(
  require.resolve("../packages/ui-transfer/src/components/withdrawForm/withdrawForm.widget"),
);
function stub(name: string, exports: object) {
  const id = load.resolve(name);
  load.cache[id] = { id, loaded: true, exports } as NodeModule;
}
let request: PromiseWithResolvers<void>;
let errors: string[];
let chainId: number;
let symbol: string;
const box = ({ children }: React.PropsWithChildren) =>
  React.createElement("div", null, children);
// Exercise the real withdrawal hook, including its failure tracking before rethrow.
const hooks = "../../../../hooks/src/";
stub(hooks + "useAccount", {
  useAccount: () => ({
    account: {
      assetsManager: {
        withdraw: () => request.promise.then(() => ({ success: true })),
      },
    },
    state: {},
  }),
});
stub(hooks + "useConfig", { useConfig: () => "mainnet" });
stub(hooks + "paxeer-network/useCollateral", {
  useCollateral: () => ({ unsettledPnL: 0 }),
});
stub(hooks + "paxeer-network/useMaxWithdrawal", { useMaxWithdrawal: () => 10 });
stub(hooks + "paxeer-network/useChains", {
  useChains: () => [[], { findByChainId: () => undefined }],
});
stub("@paxeer-network/hooks", {
  useAccount: () => ({ account: {}, state: {} }),
  useAssetsHistory: () => [[]],
  useChains: () => [[], { findByChainId: () => ({}) }],
  useConfig: () => ({ get: () => "mainnet" }),
  useEventEmitter: () => ({ emit() {} }),
  useLocalStorage: () => [{}],
  useMaxWithdrawal: () => 10,
  useMemoizedFn: (fn: unknown) => fn,
  useWalletConnector: () => ({ connectedChain: { id: chainId } }),
  useWalletTopic() {},
  useWithdraw: load(hooks + "paxeer-network/useWithdraw").useWithdraw,
});
stub("@paxeer-network/i18n", {
  Trans: box,
  useTranslation: () => ({
    t: (key: keyof typeof transfer) => transfer[key] ?? key,
  }),
});
stub("@paxeer-network/react-app", { useAppContext: () => ({}) });
stub("@paxeer-network/ui", {
  Box: box,
  Flex: box,
  Text: box,
  Tabs: box,
  TabPanel: box,
  textVariants: () => "",
  useScreen: () => ({ isMobile: true }),
  cn: () => "",
  cue() {},
  toast: { success() {}, error: (message: string) => errors.push(message) },
});
stub("@paxeer-network/ui-connector", { useAuthGuard: () => true });
stub("../unsettlePnlInfo/useSettlePnl", { useSettlePnl: () => ({}) });
stub("./hooks/useWithdrawToken", {
  useWithdrawToken: () => ({
    sourceToken: { symbol },
    isTokenSupportedOnChain: () => true,
  }),
});
stub("./hooks/useWithdrawFee", { useWithdrawFee: () => 0 });
stub("./hooks/useWithdrawAccountId", { useWithdrawAccountId: () => ({}) });
stub("./hooks/useVaultBalance", { useVaultBalance: () => ({}) });
stub("./hooks/useWithdrawLTV", { useWithdrawLTV: () => ({}) });
for (const [file, component] of Object.entries({
  "../LTV": "LtvWidget",
  "../accountIdInput": "TextAreaInput",
  "../availableQuantity": "AvailableQuantity",
  "../brokerWallet": "BrokerWallet",
  "../chainSelect": "ChainSelect",
  "../exchangeDivider": "ExchangeDivider",
  "../quantityInput": "QuantityInput",
  "../unsettlePnlInfo": "UnsettlePnlInfo",
  "../withdrawAction": "WithdrawAction",
  "../withdrawWarningMessage": "WithdrawWarningMessage",
  "./addWalletDialog": "AddWalletDialog",
  "./walletSelector": "WalletSelector",
}))
  stub(file, { [component]: box });
stub("../reverseConvert/reverseConvert.widget", {});
const { WithdrawFormWidget } = load("./withdrawForm.widget");
const { WithdrawForm } = load("./withdrawForm.ui");

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  errors = [];
  chainId = 125;
  symbol = "USDC";
  let view: ReactTestRenderer;
  const render = () =>
    act(() => {
      view = create(React.createElement(WithdrawFormWidget));
    });
  const props = () => view.root.findByType(WithdrawForm).props;
  const quantity = (amount: string) =>
    act(() => props().onQuantityChange(amount));
  const line = (role: string) =>
    view.root.findAllByProps({ role }).map((n) => n.children.join(""));
  render();
  t.after(() => {
    act(() => view.unmount());
  });
  quantity("1");
  function press() {
    request = Promise.withResolvers<void>();
    let done: Promise<void>;
    act(() => {
      done = props().onWithdraw();
    });
    assert.ok(props().loading);
    return async (error?: unknown) =>
      act(async () => {
        if (error) request.reject(error);
        else request.resolve();
        await done;
      });
  }
  return {
    press,
    props,
    line,
    quantity,
    tick: (ms: number) => act(() => t.mock.timers.tick(ms)),
    update: () =>
      act(() => view.update(React.createElement(WithdrawFormWidget))),
    reopen: () => {
      act(() => view.unmount());
      render();
    },
  };
}

test("slow withdrawal explains the wait only from 3 seconds until completion", async (t) => {
  const form = setup(t);
  const finish = form.press();
  form.tick(2999);
  assert.deepEqual(form.line("status"), []);
  form.tick(1);
  assert.deepEqual(form.line("status"), [
    "Withdrawal in progress. The network check can take up to 15 seconds. Check your wallet for a request.",
  ]);
  await finish();
  assert.deepEqual(form.line("status"), []);
});

test("a 1 second withdrawal never shows a status", async (t) => {
  const form = setup(t);
  const finish = form.press();
  form.tick(1000);
  assert.deepEqual(form.line("status"), []);
  await finish();
  form.tick(3000);
  assert.deepEqual(form.line("status"), []);
});

const timeout = new SubmissionPreflightError("gas", new Error("timeout"));
const retry =
  "The network did not answer in time, so nothing was sent. Please try again.";
test("preflight alert outlives toast and clears on retry, amount change or reopen", async (t) => {
  const form = setup(t);
  const finish = form.press();
  form.tick(15000);
  await finish(timeout);
  form.tick(8001);
  assert.deepEqual(form.line("status"), []);
  assert.deepEqual(form.line("alert"), [retry]);
  assert.deepEqual(errors, [retry]);
  const again = form.press();
  assert.deepEqual(form.line("alert"), []);
  await again(timeout);
  assert.deepEqual(form.line("alert"), [retry]);
  form.quantity("2");
  assert.deepEqual(form.line("alert"), []);
  await form.press()(timeout);
  assert.deepEqual(form.line("alert"), [retry]);
  form.reopen();
  assert.deepEqual(form.line("alert"), []);
});

test("a different wallet, token, chain or destination clears the reason", async (t) => {
  const form = setup(t);
  for (const change of [
    () => form.props().onSelectWallet("different"),
    () => {
      symbol = "USDL";
      form.update();
    },
    () => {
      chainId++;
      form.update();
    },
    () => form.props().setWithdrawTo("accountId"),
  ]) {
    form.quantity("1");
    await form.press()(timeout);
    assert.deepEqual(form.line("alert"), [retry]);
    act(change);
    assert.deepEqual(form.line("alert"), []);
  }
});

test("a late failure cannot attach to an edited or reopened form", async (t) => {
  const form = setup(t);
  const edited = form.press();
  form.quantity("2");
  await edited(timeout);
  assert.deepEqual(form.line("alert"), []);
  const closed = form.press();
  form.reopen();
  form.tick(3000);
  assert.deepEqual(form.line("status"), []);
  await closed(timeout);
  assert.deepEqual(form.line("alert"), []);
  assert.deepEqual(errors, [retry, retry]);
});

test("an estimator error is not a wallet refusal even if a node used code 4001", async (t) => {
  const form = setup(t);
  await form.press()(new SubmissionPreflightError("gas", { code: 4001 }));
  assert.deepEqual(form.line("alert"), [retry]);
  assert.deepEqual(errors, [retry]);
});

test("direct and wrapped wallet refusals only toast the translated rejection", async (t) => {
  const form = setup(t);
  for (const refusal of [
    Object.assign(new Error("User rejected the request."), { code: 4001 }),
    new Error("outer", {
      cause: new Error("inner", { cause: { code: 4001 } }),
    }),
  ]) {
    await form.press()(refusal);
    assert.equal(errors.at(-1), transfer["transfer.rejectTransaction"]);
    assert.deepEqual(form.line("alert"), []);
  }
});

test("wallet and receipt timeouts retain the toast reason without promising nothing was sent", async (t) => {
  const form = setup(t);
  for (const error of [
    new WalletSendTimeoutError(new Error("timeout")),
    new Error("Transaction timed out (hash: 0x" + "ab".repeat(32) + ")"),
  ]) {
    await form.press()(error);
    assert.equal(errors.at(-1), errorMessageForDisplay(error));
    assert.doesNotMatch(errors.at(-1)!, /nothing was sent/);
    assert.deepEqual(form.line("alert"), [errors.at(-1)]);
  }
});

test("withdrawal tracking preserves a decoded revert with bigint arguments", async (t) => {
  const form = setup(t);
  const failure = Object.assign(new Error("execution reverted"), {
    args: [1000000n],
    data: encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsDeadlineExpired",
    }),
  });
  await form.press()(failure);
  assert.match(errors[0], /transaction deadline passed/i);
  assert.deepEqual(form.line("alert"), errors);
});

test("only the error toast default extends to 8 seconds", () => {
  const { Toaster } = require("../packages/ui/src/toast/Toaster");
  const { toastOptions } = Toaster({}).props;
  const { toast, useToasterStore } = createRequire(
    require.resolve("../packages/ui/src/toast/Toaster"),
  )("react-hot-toast");
  toast.error("default");
  toast.error("caller", { duration: 1234 });
  toast.success("success");
  toast.loading("loading");
  toast.custom("custom");
  function Probe() {
    const { toasts } = useToasterStore(toastOptions);
    assert.deepEqual(
      Object.fromEntries(
        toasts.map((item: { message: string; duration: number }) => [
          item.message,
          item.duration,
        ]),
      ),
      {
        default: 8000,
        caller: 1234,
        success: 3000,
        loading: 5000,
        custom: 5000,
      },
    );
    return null;
  }
  const view = create(React.createElement(Probe));
  view.unmount();
});
