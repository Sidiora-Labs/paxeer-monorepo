import { expect, test } from 'vitest';
import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeFunctionData,
  encodeFunctionData,
  encodeFunctionResult,
  type Abi,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import {
  ChainCreationAdapter,
  KnownPurchaseNotSubmittedError,
  type FirstPurchaseQuote,
} from './creation-adapters';
import { CreationController } from './creation-controller';
import type { CreationStorage } from './creation-storage';
import {
  MemoryCreationStore,
  abi,
  chain,
  creationWireDraft,
  creationWireFixture,
  deployment,
  owner,
} from './creation-wire.fixture';

const BUY_SELECTOR = '0x1622dbe4';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Fixture = Awaited<ReturnType<typeof creationWireFixture>>;
interface WalletCall {
  functionName: string;
  selector: string;
  requestsSinceMark: number;
}

// Builds a purchase-ready launch, then reopens it through clients whose every
// public request costs `latencyMs`. Wallet requests are counted as well.
async function slowPurchaseFixture(latencyMs: number) {
  const f = await creationWireFixture();
  try {
    const draft = creationWireDraft();
    await f.controller.reviewDraft(draft);
    await f.controller.approve();
    await f.controller.reviewDraft(draft);
    const attempt = await f.controller.create();
    await f.controller.resume(attempt.intentId);
    await f.controller.approvePurchase(attempt.intentId);
    f.controller.dispose();
    const requests: string[] = [];
    let mark = 0;
    const walletCalls: WalletCall[] = [];
    const publicClient = createPublicClient({
      chain,
      cacheTime: 0,
      transport: custom(
        {
          async request({ method, params }) {
            requests.push(`public:${method}`);
            await sleep(latencyMs);
            return f.peer.rpc(method, params as unknown[]);
          },
        },
        { retryCount: 0 },
      ),
    });
    const baseWallet = createWalletClient({
      account: owner,
      chain,
      transport: custom(
        {
          async request({ method, params }) {
            requests.push(`wallet:${method}`);
            return f.peer.rpc(method, params as unknown[]);
          },
        },
        { retryCount: 0 },
      ),
    });
    const wallet = {
      ...baseWallet,
      writeContract: (async (args: {
        abi: Abi;
        functionName: string;
        args: readonly unknown[];
      }) => {
        walletCalls.push({
          functionName: args.functionName,
          selector: encodeFunctionData({
            abi: args.abi,
            functionName: args.functionName,
            args: args.args,
          }).slice(0, 10),
          requestsSinceMark: requests.length - mark,
        });
        return baseWallet.writeContract(
          args as Parameters<typeof baseWallet.writeContract>[0],
        );
      }) as typeof baseWallet.writeContract,
    };
    const adapter = new ChainCreationAdapter(
      publicClient as PublicClient,
      wallet as WalletClient,
      deployment,
      () => f.scope,
    );
    const storage: Pick<CreationStorage, keyof CreationStorage> =
      new MemoryCreationStore(owner, f.memoryStorage.database);
    const controller = new CreationController(
      adapter,
      storage as CreationStorage,
      (message) => f.wallet.signMessage({ account: owner, message }),
    );
    return {
      ...f,
      intentId: attempt.intentId,
      adapter,
      controller,
      requests,
      walletCalls,
      markRequests() {
        mark = requests.length;
      },
      requestsSinceMark() {
        return requests.length - mark;
      },
      async close() {
        controller.dispose();
        await f.close();
      },
    };
  } catch (error) {
    await f.close();
    throw error;
  }
}

function buyHashes(f: Fixture) {
  return [...f.peer.transactions.entries()]
    .filter(
      ([, value]) =>
        decodeFunctionData({ abi, data: value.input as Hex }).functionName ===
        'buy',
    )
    .map(([hash]) => hash);
}

// Replaces the peer's quoter answer while keeping every other operation.
function overrideQuote(
  f: Fixture,
  answer: (amountIn: bigint) => { amountOut: bigint; priceImpactBps: bigint },
) {
  const execute = f.peer.execute.bind(f.peer);
  f.peer.execute = (tx, commit) => {
    const data = (tx.data ?? tx.input) as Hex;
    const decoded = decodeFunctionData({ abi, data });
    if (decoded.functionName !== 'quoteExactInput') return execute(tx, commit);
    const quoted = answer(BigInt(String(decoded.args[1])));
    return encodeFunctionResult({
      abi,
      functionName: 'quoteExactInput',
      result: { ...quoted, feeAmount: 0n },
    });
  };
}

async function waitFor(check: () => boolean, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > until) throw new Error('Condition did not settle');
    await sleep(20);
  }
}

async function firstBuyIsSentUnderPublicClientLatency() {
  const f = await slowPurchaseFixture(150);
  try {
    const quote = await f.controller.reviewPurchase(f.intentId, 100);
    await sleep(3000);
    f.markRequests();
    const attempt = await f.controller.buy(f.intentId, false, false);
    expect(f.walletCalls).toHaveLength(1);
    expect(f.walletCalls[0].functionName).toBe('buy');
    expect(f.walletCalls[0].selector).toBe(BUY_SELECTOR);
    expect(f.walletCalls[0].requestsSinceMark).toBeLessThanOrEqual(30);
    expect(f.controller.state.phase).toBe('purchase_submitted');
    expect(attempt.purchaseState).toBe('submitted');
    expect(buyHashes(f)).toEqual([attempt.purchaseTxHash]);
    const sent = f.peer.transactions.get(attempt.purchaseTxHash as Hex)!;
    const decoded = decodeFunctionData({ abi, data: sent.input as Hex });
    expect(decoded.functionName).toBe('buy');
    expect(decoded.args?.[2]).toBe(BigInt(quote.minOutRaw));
    expect(decoded.args?.[3]).toBe(BigInt(Math.floor(quote.deadline / 1000)));
  } finally {
    await f.close();
  }
}

async function worseFreshQuoteBelowMinimumStillRefuses() {
  const f = await slowPurchaseFixture(150);
  try {
    const quote = await f.controller.reviewPurchase(f.intentId, 100);
    overrideQuote(f, () => ({
      amountOut: BigInt(quote.minOutRaw) - 1n,
      priceImpactBps: 1n,
    }));
    await sleep(3000);
    f.markRequests();
    const refused = await f.controller
      .buy(f.intentId, false, false)
      .then(() => undefined, (error: unknown) => error);
    expect(refused).toBeInstanceOf(KnownPurchaseNotSubmittedError);
    expect((refused as Error).message).toContain(
      'Pool reserves changed beyond your minimum',
    );
    expect(f.requestsSinceMark()).toBeLessThanOrEqual(30);
    expect(f.walletCalls).toHaveLength(0);
    expect(buyHashes(f)).toHaveLength(0);
    expect(f.controller.state.quote).toBeUndefined();
    expect((await f.storage.history())[0]).toMatchObject({
      purchaseState: 'review_required',
    });
    expect((await f.storage.history())[0].purchaseTxHash).toBeUndefined();
  } finally {
    await f.close();
  }
}

async function openReviewRequotesAndKeepsConsentOnlyWhenNoWorse() {
  const f = await slowPurchaseFixture(0);
  try {
    let impact = 600n;
    overrideQuote(f, (amountIn) => ({
      amountOut: amountIn * 10n,
      priceImpactBps: impact,
    }));
    f.controller.purchaseRequoteMs = 50;
    const reviewed = await f.controller.reviewPurchase(f.intentId, 100);
    expect(reviewed.priceImpactBps).toBe(600);
    impact = 700n;
    await waitFor(() => f.controller.state.quote === undefined, 10000);
    expect(f.controller.state.phase).toBe('resolved');
    expect(f.controller.state.message).toContain('Price impact');
    await expect(f.controller.buy(f.intentId, true, false)).rejects.toThrow(
      'A fresh purchase review is required.',
    );
    const second = await f.controller.reviewPurchase(f.intentId, 100);
    expect(second.priceImpactBps).toBe(700);
    impact = 650n;
    await waitFor(() => {
      const current: FirstPurchaseQuote | undefined = f.controller.state.quote;
      return !!current && current !== second;
    }, 10000);
    f.controller.purchaseRequoteMs = 60000;
    const refreshed = f.controller.state.quote!;
    expect(refreshed.priceImpactBps).toBe(650);
    expect(refreshed.slippageBps).toBe(second.slippageBps);
    expect(refreshed.deadline).toBeGreaterThanOrEqual(second.deadline);
    expect(f.controller.state.phase).toBe('purchase_review');
    await expect(f.controller.buy(f.intentId, false, false)).rejects.toThrow(
      'Acknowledge high price impact',
    );
    const attempt = await f.controller.buy(f.intentId, true, false);
    expect(attempt.purchaseState).toBe('submitted');
    expect(f.walletCalls.map((call) => call.selector)).toEqual([BUY_SELECTOR]);
    expect(buyHashes(f)).toHaveLength(1);
  } finally {
    await f.close();
  }
}

test(
  firstBuyIsSentUnderPublicClientLatency.name,
  { timeout: 90000 },
  firstBuyIsSentUnderPublicClientLatency,
);
test(
  worseFreshQuoteBelowMinimumStillRefuses.name,
  { timeout: 90000 },
  worseFreshQuoteBelowMinimumStillRefuses,
);
test(
  openReviewRequotesAndKeepsConsentOnlyWhenNoWorse.name,
  { timeout: 60000 },
  openReviewRequotesAndKeepsConsentOnlyWhenNoWorse,
);
