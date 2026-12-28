// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createWalletClient, custom, erc20Abi, zeroAddress } from "viem";
import { useDepositAction } from "../../../../ui-transfer/src/components/depositForm/hooks/useDepositAction";
import { createPaxeerEIP1193Provider } from "../wallet/embedded/eip1193";
import { PaxeerWallet } from "../wallet/embedded/sdk";
import { classifyError, errorMessageForDisplay } from "./classify";

const { error, success, emit } = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  emit: vi.fn(),
}));
vi.mock("@paxeer-network/hooks", () => ({ useEventEmitter: () => ({ emit }) }));
vi.mock("@paxeer-network/ui", () => ({
  toast: { error, success },
  cue: vi.fn(),
}));
vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({ t: String }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { user: {}, access_token: true } },
      }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe() {} } },
      }),
    },
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function embedded(code: string, status: number, message?: unknown) {
  const post = vi.fn(async (_url: string) =>
    Response.json(
      {
        error: code,
        message,
        request_id: "private-response-field",
      },
      { status },
    ),
  );
  const wallet = new PaxeerWallet({
    apiUrl: "/api",
    supabaseUrl: "mock",
    supabaseAnonKey: "mock",
    fetch: async (url) =>
      String(url).endsWith("/me")
        ? Response.json({
            wallet: { address: zeroAddress, chain_id: 125 },
            chain: { id: 125 },
          })
        : post(String(url)),
  });
  const provider = createPaxeerEIP1193Provider({
    wallet,
    chainId: 125,
    rpcUrl: "/rpc",
    fetchImpl: async () => {
      throw new Error("Unexpected chain call");
    },
  });
  const client = createWalletClient({
    account: zeroAddress,
    transport: custom(provider),
  });
  return { post, provider, client, wallet };
}

const fallback = "Not sent. This wallet's safety limit stopped it.";
const daily = "Not sent. Try a smaller amount tomorrow.";
const limit =
  "Not sent. For your safety this wallet sends at most 1,000 dollars at a time. You can send a smaller amount.";

it.each([
  ["spend_tx_limit", 403, limit, limit],
  ["spend_daily_limit", 403, daily, daily],
  [
    "spend_price_unavailable",
    503,
    "Not sent. A price is unavailable.",
    "Not sent. A price is unavailable.",
  ],
  [
    "spend_unreadable",
    422,
    "Not sent. The payment could not be read.",
    "Not sent. The payment could not be read.",
  ],
  [
    "spend_future",
    403,
    "Not sent. Timeout waiting for transaction receipt.",
    "Not sent. Timeout waiting for transaction receipt.",
  ],
  ["spend_missing", 403, undefined, fallback],
  ["spend_empty", 403, "   ", fallback],
  ["spend_object", 403, { reason: "private-response-field" }, fallback],
  ["spend_long", 403, "a".repeat(10000), "a".repeat(200)],
  [
    "spend_markup",
    403,
    'Not sent. <strong>Limit</strong><img src="x"> reached.',
    "Not sent. Limit reached.",
  ],
] as const)(
  "keeps the amount and shows one plain refusal for %s",
  async (code, status, message, expected) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { post, provider, client } = embedded(code, status, message);
    let caught: unknown;
    const { result } = renderHook(() => {
      const [quantity, setQuantity] = useState("1500");
      const action = useDepositAction({
        quantity,
        approve: vi.fn(),
        onSuccess: () => setQuantity(""),
        deposit: async () => {
          try {
            return await client.writeContract({
              chain: null,
              address: zeroAddress,
              abi: erc20Abi,
              functionName: "transfer",
              args: [zeroAddress, BigInt(quantity)],
              nonce: 0,
              gas: 100000n,
            });
          } catch (reason) {
            caught = reason;
            throw reason;
          }
        },
      });
      return { quantity, ...action };
    });
    try {
      await act(async () => {
        await result.current.onDeposit();
      });
      expect(post).toHaveBeenCalledExactlyOnceWith("/api/v1/wallet/send");
      expect(result.current.quantity).toBe("1500");
      expect(result.current.isMutating).toBe(false);
      expect(emit).not.toHaveBeenCalled();
      expect(success).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledExactlyOnceWith(expected);
      expect(result.current.depositError).toBe(expected);
      expect(classifyError(caught)).toMatchObject({
        code: "WALLET_SPEND_REFUSED",
        message: expected,
        isRetryable: false,
        isReportable: false,
      });
      expect(JSON.stringify(classifyError(caught))).not.toContain(
        "private-response-field",
      );
    } finally {
      provider.destroy();
    }
  },
);

it.each(["eth_signTransaction", "eth_signTypedData_v4"])(
  "preserves spend refusals from %s",
  async (method) => {
    const { provider, post } = embedded("spend_daily_limit", 403, daily);
    try {
      const params =
        method === "eth_signTransaction"
          ? [{ from: zeroAddress, to: zeroAddress, nonce: 0 }]
          : [zeroAddress, "{}"];
      const refusal = await provider
        .request({ method, params })
        .catch((e) => e);
      expect(post).toHaveBeenCalledOnce();
      expect(refusal).toMatchObject({ submissionPhase: "preflight" });
      expect(errorMessageForDisplay(refusal)).toBe(daily);
    } finally {
      provider.destroy();
    }
  },
);

it("keeps an ordinary forbidden response generic even with the same words", async () => {
  const { provider, post } = embedded("forbidden", 403, limit);
  try {
    const refusal = await provider
      .request({
        method: "eth_sendTransaction",
        params: [{ to: zeroAddress, nonce: 0 }],
      })
      .catch((e) => e);
    expect(post).toHaveBeenCalledOnce();
    expect(classifyError(refusal).code).toBe("API_FORBIDDEN");
    expect(errorMessageForDisplay(refusal)).not.toContain(limit);
  } finally {
    provider.destroy();
  }
});

it("handles the typed-data endpoint at the shared JSON boundary", async () => {
  const { wallet, provider, post } = embedded("spend_unreadable", 422, daily);
  try {
    const refusal = await wallet["callJson"](
      "POST",
      "/v1/wallet/sign-typed-data",
      {},
    ).catch((e) => e);
    expect(post).toHaveBeenCalledExactlyOnceWith(
      "/api/v1/wallet/sign-typed-data",
    );
    expect(errorMessageForDisplay(refusal)).toBe(daily);
  } finally {
    provider.destroy();
  }
});
