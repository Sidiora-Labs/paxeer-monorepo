import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { registerHooks } from "node:module";
import test from "node:test";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { BANNED_VOCABULARY, copyEntries } from "../copy/catalog.ts";
import { copyEntry } from "../copy/runtime.ts";
import type { SidioraGasQuote } from "../src/api/gas-station.ts";
import type { SponsoredAdapterRequest } from "@sidioralabs/paxeer-wallet";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && context.parentURL !== undefined) {
      const candidate = new URL(specifier, context.parentURL);
      for (const suffix of [".ts", ".tsx", "/index.ts"]) {
        const source = candidate.href.endsWith(".js") ? new URL(candidate.href.slice(0, -3) + suffix) : new URL(candidate.href + suffix);
        if (existsSync(source)) return nextResolve(source.href, context);
      }
    }
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (specifier === "next/navigation") return nextResolve("next/navigation.js", context);
    if (specifier === "next/link") return nextResolve("next/link.js", context);
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (/\.(ts|tsx)$/u.test(url) && !url.includes("/node_modules/")) {
      return {
        format: "module", shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          fileName: fileURLToPath(url),
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
        }).outputText,
      };
    }
    const loaded = nextLoad(url, context);
    return loaded.format === "commonjs" ? { ...loaded, source: undefined } : loaded;
  },
});

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");

const sdk = await import("../src/api/sdk.ts");
const wallet = await import("../src/api/wallet.ts");
const { WalletFeeController } = await import("../src/settings/wallet/model.ts");
const { WalletFeeChoice } = await import("../src/settings/wallet/wallet-screen.tsx");

async function quoteFixture(): Promise<SidioraGasQuote> {
  const { privateKeyToAccount } = await import("viem/accounts");
  const relayer = privateKeyToAccount(`0x${"0c".repeat(32)}`);
  const batch: SidioraGasQuote["batch"] = {
    chainId: 1325n,
    account: `0x${"11".repeat(20)}`,
    nonce: 0n,
    calls: [{ to: `0x${"33".repeat(20)}`, value: 0n, data: "0x1234" }],
    quote: {
      sponsor: relayer.address.toLowerCase(), token: sdk.SIDIORA_TOKEN,
      decimals: sdk.SIDIORA_DECIMALS,
      tokenAmount: 2_000_001n, maxTokenAmount: 2_100_000n,
      deadline: BigInt(Math.floor(Date.now() / 1000)) + 300n,
      quoteNonce: 7n, gasCost: 10n ** 18n,
    },
  };
  const digest = sdk.gasQuoteDigest(batch.chainId, batch.account, batch.quote);
  assert.ok(digest.ok);
  return {
    batch,
    paymaster: `0x${"44".repeat(20)}`,
    relayerSignature: await relayer.sign({ hash: digest.value as `0x${string}` }),
  };
}

test("quote consent presents six decimals, the maximum and expiry before signing", async () => {
  const quoted = await quoteFixture();
  const review = wallet.sidioraQuotePresentation(quoted);
  assert.ok(review);
  assert.equal(review.amount, "2.000001");
  assert.equal(review.maximum, "2.100000");
  assert.equal(review.deadline, new Date(Number(quoted.batch.quote.deadline) * 1000).toUTCString());
  assert.equal(review.consent, copyEntry("gas.sidiora.consent").message
    .replace("{amount}", review.amount).replace("{maximum}", review.maximum).replace("{deadline}", review.deadline));
  assert.equal(wallet.sidioraAmount(1n), "0.000001");
  assert.equal(wallet.sidioraAmount(123456789012345678901234567890n), "123456789012345678901234.567890");
});

test("missing consent cancels before looking for a provider and changed consent is refused", async () => {
  const quoted = await quoteFixture();
  const review = wallet.sidioraQuotePresentation(quoted);
  assert.ok(review);
  assert.deepEqual(await wallet.sendWalletSponsoredBatch(quoted, undefined), { outcome: "cancelled" });
  for (const changed of [
    { ...quoted, batch: { ...quoted.batch, nonce: 1n } },
    { ...quoted, batch: { ...quoted.batch, quote: { ...quoted.batch.quote, tokenAmount: 2_000_002n } } },
    { ...quoted, batch: { ...quoted.batch, calls: [] } },
    { ...quoted, paymaster: quoted.batch.account },
  ]) {
    assert.deepEqual(await wallet.sendWalletSponsoredBatch(changed, review.identity), { outcome: "rejected" });
  }
  assert.deepEqual(await wallet.sendWalletSponsoredBatch(quoted, review.identity), { outcome: "unavailable" });
});

test("expired, excessive and wrong-token quotes cannot reach signing", async () => {
  const quoted = await quoteFixture();
  const review = wallet.sidioraQuotePresentation(quoted);
  assert.ok(review);
  for (const changes of [
    { deadline: 0n }, { maxTokenAmount: 1n }, { tokenAmount: 0n },
    { token: quoted.batch.account }, { decimals: 18 },
  ]) {
    const changed = { ...quoted, batch: { ...quoted.batch, quote: { ...quoted.batch.quote, ...changes } } };
    assert.equal(wallet.sidioraQuotePresentation(changed), undefined);
    assert.deepEqual(await wallet.sendWalletSponsoredBatch(changed, review.identity), { outcome: "rejected" });
  }
});

test("absent station configuration returns the wallet unavailable shape without a request", async () => {
  const previous = process.env.PAXEER_GAS_STATION_QUOTE_URL;
  delete process.env.PAXEER_GAS_STATION_QUOTE_URL;
  try {
    const quoted = await quoteFixture();
    const outcome = await sdk.requestSidioraGasQuote({
      account: quoted.batch.account, did: `did:layerx:${"55".repeat(32)}`, nonce: quoted.batch.nonce, calls: quoted.batch.calls,
      maxTokenAmount: quoted.batch.quote.maxTokenAmount, gasCost: quoted.batch.quote.gasCost,
    }, quoted.batch.chainId);
    assert.deepEqual(outcome, { ok: false, failure: { outcome: "unavailable" } });
    assert.deepEqual(await sdk.sendSponsoredBatch(quoted, "0x", 0n, "0x"), { outcome: "unavailable" });
  } finally {
    if (previous === undefined) delete process.env.PAXEER_GAS_STATION_QUOTE_URL;
    else process.env.PAXEER_GAS_STATION_QUOTE_URL = previous;
  }
});

test("provider refusals retain the existing wallet outcome vocabulary", () => {
  for (const [code, outcome] of [[4001, "cancelled"], [4100, "rejected"], [4900, "unavailable"], [4901, "unavailable"]] as const) {
    assert.deepEqual(wallet.walletSendFailure({ code }), { outcome });
  }
  assert.deepEqual(wallet.walletSendFailure(null), { outcome: "failed" });
});

test("the settings controller drives the real fee selection and renders catalogue copy", () => {
  const controller = new WalletFeeController();
  const initial = controller.choose("paxeer", "");
  const onChange = controller.choose.bind(controller);
  const native = renderToStaticMarkup(createElement(WalletFeeChoice, { snapshot: initial, onChange }));
  assert.ok(native.includes(copyEntry("gas.sidiora.paxeer").message));
  assert.ok(native.includes(copyEntry("gas.sidiora.choose").message));
  assert.ok(native.includes('role="radiogroup"'));
  assert.equal(native.split('role="radio"').length - 1, 2);
  assert.ok(native.includes('aria-checked="true"'));
  for (const rendered of native.split("<input").slice(1)) assert.match(rendered, /aria-hidden="true"/u);
  assert.doesNotMatch(native, /<select/u);
  try {
    const selected = controller.choose("sidiora", "2.100001");
    assert.equal(selected.valid, true);
    assert.deepEqual(wallet.walletFeePreference(), { currency: "sidiora", maximum: 2_100_001n });
    const html = renderToStaticMarkup(createElement(WalletFeeChoice, { snapshot: selected, onChange }));
    assert.ok(html.includes(copyEntry("gas.sidiora.maximum").message));
    assert.ok(html.includes(copyEntry("gas.sidiora.review").message));
    assert.ok(html.includes('value="2.100001"'));
    assert.match(html, /<label for="[^"]+"/u);
    assert.doesNotMatch(html, /aria-invalid="true"/u);
    for (const maximum of ["", "0", "-1", "1e3", "0.0000001"]) {
      const invalid = controller.choose("sidiora", maximum);
      assert.equal(invalid.valid, false);
      assert.deepEqual(wallet.walletFeePreference(), { currency: "sidiora" });
      const error = renderToStaticMarkup(createElement(WalletFeeChoice, { snapshot: invalid, onChange }));
      assert.ok(error.includes('role="alert"'));
      assert.ok(error.includes(copyEntry("gas.sidiora.invalid").message));
      assert.ok(error.includes('aria-invalid="true"'));
      assert.match(error, /aria-describedby="[^"]+"/u);
    }
  } finally {
    controller.choose("paxeer", "");
  }
});

test("Sidiora copy is generated from the catalogue and remains within vocabulary rules", () => {
  const entries = copyEntries.filter((entry) => entry.key.startsWith("gas.sidiora."));
  assert.ok(entries.length > 0);
  for (const entry of entries) {
    assert.equal(copyEntry(entry.key).message, entry.message);
    assert.equal(entry.surface, "default");
    assert.equal(entry.moneyAdjacent, true);
    for (const banned of BANNED_VOCABULARY) assert.doesNotMatch(entry.message, new RegExp(`\\b${banned}\\b`, "iu"));
  }
  const scripts = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
  for (const name of ["test", "test:component"]) assert.ok(scripts.scripts[name]?.includes("e2e/gas-station.test.ts"));
});


test("private sponsorship carries exact SDK constructions and binds every approved quote field", async () => {
  const { PaxeerProvider, constructionDigest, toWireConstruction } = await import("../../../sdk/wallet/src/provider.ts");
  const quoted = await quoteFixture();
  const provider = new PaxeerProvider({ gatewayUrl: "http://127.0.0.1:1", rpcUrl: "http://127.0.0.1:1", token: () => null, chainId: Number(quoted.batch.chainId) });
  const module = wallet.sponsoredWalletModule(quoted, provider);
  const construction = module.construction(quoted.batch);
  assert.deepEqual(construction, {
    kind: "sponsored_batch", chainId: "1325", account: quoted.batch.account, nonce: "0",
    calls: [{ to: quoted.batch.calls[0]!.to, value: "0", data: "0x1234" }],
    quote: { sponsor: quoted.batch.quote.sponsor, token: sdk.SIDIORA_TOKEN.toLowerCase(),
      maxTokenAmount: "2100000", tokenAmount: "2000001", deadline: quoted.batch.quote.deadline.toString(), quoteNonce: "7", gasCost: (10n ** 18n).toString() },
  });
  const digest = sdk.sponsoredBatchDigest(quoted.batch);
  assert(digest.ok);
  assert.equal(constructionDigest(construction), digest.value);
  const authorization = toWireConstruction({ kind: "eip7702_authorization", chainId: 1325n, address: quoted.paymaster as `0x${string}`, nonce: 8n });
  assert.deepEqual(authorization, { kind: "eip7702_authorization", chainId: "1325", address: quoted.paymaster, nonce: "8" });
  const authDigest = sdk.eip7702AuthorizationDigest({ chainId: 1325n, address: quoted.paymaster, nonce: 8n });
  assert(authDigest.ok);
  assert.equal(constructionDigest(authorization), authDigest.value);
  assert.throws(() => toWireConstruction({ ...construction, kind: "bare_digest" } as never));
  assert.throws(() => toWireConstruction({ ...construction, domain: "other" } as never));
  const review = wallet.sidioraQuotePresentation(quoted)!;
  for (const changed of [
    { ...quoted, batch: { ...quoted.batch, chainId: 125n } },
    { ...quoted, batch: { ...quoted.batch, account: quoted.paymaster } },
    { ...quoted, batch: { ...quoted.batch, calls: [{ ...quoted.batch.calls[0]!, to: quoted.paymaster }] } },
    { ...quoted, batch: { ...quoted.batch, calls: [{ ...quoted.batch.calls[0]!, data: "0x1235" }] } },
    { ...quoted, batch: { ...quoted.batch, calls: [{ ...quoted.batch.calls[0]!, value: 1n }] } },
    { ...quoted, batch: { ...quoted.batch, quote: { ...quoted.batch.quote, sponsor: quoted.paymaster } } },
    { ...quoted, batch: { ...quoted.batch, quote: { ...quoted.batch.quote, quoteNonce: 8n } } },
    { ...quoted, batch: { ...quoted.batch, quote: { ...quoted.batch.quote, deadline: quoted.batch.quote.deadline + 1n } } },
    { ...quoted, relayerSignature: "0x01" },
  ]) assert.deepEqual(await wallet.sendWalletSponsoredBatch(changed, review.identity), { outcome: "rejected" });
  assert.equal(wallet.sidioraQuotePresentation(quoted, quoted.batch.quote.deadline), undefined);
  await assert.rejects(provider.request({ method: "eth_sign", params: [quoted.batch.account, digest.value] }));
  assert.deepEqual(await wallet.resumeWalletSponsoredSubmission(quoted.batch.account), { outcome: "unavailable" });
});

class MemoryStorage {
  readonly #items = new Map<string, string>();
  getItem(key: string): string | null { return this.#items.get(key) ?? null; }
  setItem(key: string, value: string): void { this.#items.set(key, value); }
  removeItem(key: string): void { this.#items.delete(key); }
}

const NODE_ROOT_METHODS: ReadonlySet<string> = new Set([
  "px_resolveAccount",
  "px_getAccount",
  "px_getBalances",
  "px_listAssets",
  "px_getNetwork",
  "px_getCapabilities",
  "px_getRouteCatalogue",
  "px_getHistory",
  "px_getUnifiedHistory",
  "px_listHolderRecords",
  "px_getCommit",
  "px_getValidators",
  "px_getReceiptKeys",
  "px_getSequenceBatch",
  "pax_sequencerReceipt",
]);

const ZERO_WORD = `0x${"0".repeat(64)}`;

function walletWindow(answer: (method: string, params: readonly unknown[]) => unknown) {
  const methods: string[] = [];
  const paxeer = {
    isPaxeer: true,
    request: async ({ method, params = [] }: { method: string; params?: readonly unknown[] }) => {
      methods.push(method);
      return answer(method, params);
    },
  };
  Object.assign(globalThis, { window: { ethereum: paxeer, localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage(), confirm: () => true } });
  return methods;
}

test("a write never resumes another call's retained sponsored submission as its own", async () => {
  const { privateKeyToAccount } = await import("viem/accounts");
  const signer = privateKeyToAccount(`0x${"0b".repeat(32)}`);
  const account = signer.address.toLowerCase();
  const fixture = await quoteFixture();
  const approveCall = { to: `0x${"66".repeat(20)}`, value: 0n, data: "0x095ea7b3" };
  const writeCall = { to: `0x${"77".repeat(20)}`, value: 0n, data: "0x12345678" };
  const approveHash = `0x${"aa".repeat(32)}`;
  const relayer = privateKeyToAccount(`0x${"0c".repeat(32)}`);
  const quote = { ...fixture.batch.quote, sponsor: relayer.address.toLowerCase() };
  const quoteDigest = sdk.gasQuoteDigest(fixture.batch.chainId, account, quote);
  assert.ok(quoteDigest.ok);
  const quoted: SidioraGasQuote = {
    ...fixture, batch: { ...fixture.batch, account, calls: [approveCall], quote },
    relayerSignature: await relayer.sign({ hash: quoteDigest.value as `0x${string}` }),
  };
  const pendingReport = { status: "pending", tx_hash: approveHash, station: null };
  const methods = walletWindow(async (method, params) => {
    switch (method) {
      case "eth_accounts": return [account];
      case "eth_chainId": return `0x${quoted.batch.chainId.toString(16)}`;
      case "eth_getCode": return `0xef0100${quoted.paymaster.slice(2)}`;
      case "eth_call": return ZERO_WORD;
      case "eth_getTransactionCount": return "0x0";
      case "eth_sign": return signer.sign({ hash: params[1] as `0x${string}` });
      case "paxeer_submitSponsored": case "paxeer_sponsoredStatus": return pendingReport;
      default: throw new Error(`unexpected ${method}`);
    }
  });
  try {
    const review = wallet.sidioraQuotePresentation(quoted);
    assert.ok(review);
    assert.deepEqual(await wallet.sendWalletSponsoredBatch(quoted, review.identity), { outcome: "unconfirmed", transactionHash: approveHash });
    assert.deepEqual(await wallet.resumeWalletSponsoredSubmission(account, writeCall), { outcome: "failed", detail: wallet.SPONSORED_SUBMISSION_PENDING });
    assert.deepEqual(await wallet.resumeWalletSponsoredSubmission(account, approveCall), { outcome: "unconfirmed", transactionHash: approveHash });
    assert.equal(wallet.chooseWalletFee("sidiora", "2.1"), true);
    methods.length = 0;
    assert.deepEqual(await wallet.sendWalletPrecompileCall(account, () => writeCall), { outcome: "failed", detail: wallet.SPONSORED_SUBMISSION_PENDING });
    assert.ok(!methods.includes("eth_estimateGas"));
    assert.ok(!methods.includes("paxeer_submitSponsored"));
  } finally {
    wallet.chooseWalletFee("paxeer", "");
    delete (globalThis as { window?: unknown }).window;
  }
});

async function sponsored_pending_submission_is_not_reported_as_a_missing_wallet() {
  const { SendOutcome } = await import("../src/app/_markets/send-outcome.tsx");
  assert.equal(wallet.SPONSORED_SUBMISSION_PENDING, "an earlier sponsored submission is still pending; try again once it settles");
  const html = renderToStaticMarkup(createElement(SendOutcome, {
    outcome: { outcome: "failed", detail: wallet.SPONSORED_SUBMISSION_PENDING },
  }));
  assert.ok(html.includes(wallet.SPONSORED_SUBMISSION_PENDING));
  assert.ok(!html.includes("No Paxeer wallet is connected."));
}

test(sponsored_pending_submission_is_not_reported_as_a_missing_wallet);

async function launchpad_sponsored_fee_sends_the_approve_then_the_write(): Promise<void> {
  const launchpad = await import("../src/app/launchpad/launchpad-client.tsx");
  const { launchpadApproveCall } = await import("../../../services/agent/sdk/typescript/src/launchpad.ts");
  const { privateKeyToAccount } = await import("viem/accounts");
  const signer = privateKeyToAccount(`0x${"0b".repeat(32)}`);
  const relayer = privateKeyToAccount(`0x${"0c".repeat(32)}`);
  const account = signer.address.toLowerCase();
  const usdl = `0x${"88".repeat(20)}`;
  const fixture = await quoteFixture();
  const { committedReceipt, committedRecording } = await import("./native-receipt-fixture.ts");
  const approveHash = committedReceipt.txHash;
  const writeHash = `0x${"bb".repeat(32)}`;
  const order = { pool: `0x${"99".repeat(20)}`, amountIn: 5_000_000n, minOut: 1n, deadline: 2_000_000_000n };
  const approveCall = launchpadApproveCall(usdl, order.amountIn);
  const writeCall = sdk.launchpadBuyCall(order);
  const submissions: SponsoredAdapterRequest[] = [];
  const quotedCalls: unknown[] = [];
  const consents: string[] = [];
  const approving: boolean[] = [];
  const events: string[] = [];
  let receiptChecks = 0;
  const methods = walletWindow(async (method, params) => {
    if (NODE_ROOT_METHODS.has(method) || method === "eth_getRawTransactionByHash") {
      const endpoint = process.env.LAYERX_NODE_ENDPOINT;
      assert.ok(endpoint);
      const response = await fetch(endpoint, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params }),
      });
      assert.equal(response.ok, true);
      const document = await response.json() as { result: unknown; error?: unknown };
      assert.equal(document.error, undefined);
      return document.result;
    }
    switch (method) {
      case "eth_accounts": return [account];
      case "eth_chainId": return `0x${fixture.batch.chainId.toString(16)}`;
      case "eth_getCode": return `0xef0100${fixture.paymaster.slice(2)}`;
      case "eth_call": {
        const call = params[0] as { to: string };
        if (call.to.toLowerCase() === usdl) return ZERO_WORD;
        if (call.to.toLowerCase() === account) return `0x${submissions.length.toString(16).padStart(64, "0")}`;
        assert.equal(call.to.toLowerCase(), sdk.LAUNCHPAD_PRECOMPILE.toLowerCase());
        return `0x${"0".repeat(24)}${usdl.slice(2)}`;
      }
      case "eth_estimateGas": return "0x5208";
      case "eth_gasPrice": return "0x1";
      case "eth_getTransactionCount": return `0x${submissions.length.toString(16)}`;
      case "eth_sign": return signer.sign({ hash: params[1] as `0x${string}` });
      case "eth_getTransactionReceipt":
        assert.deepEqual(params, [approveHash]);
        receiptChecks += 1;
        events.push(receiptChecks === 1 ? "approve-pending" : "approve-mined");
        return receiptChecks === 1 ? null : { status: "0x1", transactionHash: approveHash };
      case "paxeer_submitSponsored": {
        const request = params[0] as SponsoredAdapterRequest;
        assert.deepEqual(approving, submissions.length === 0 ? [true] : [true, false]);
        submissions.push(request);
        events.push(submissions.length === 1 ? "approve" : "write");
        return { status: "pending", tx_hash: submissions.length === 1 ? approveHash : writeHash, station: null };
      }
      case "paxeer_sponsoredStatus":
        if (receiptChecks === 0) {
          assert.equal(submissions.length, 1);
          return { status: "pending", tx_hash: approveHash, station: null };
        }
        assert.equal(receiptChecks, 2);
        if (submissions.length === 2) {
          return { status: "pending", tx_hash: writeHash, station: null };
        }
        assert.equal(submissions.length, 1);
        return {
          status: "confirmed", tx_hash: approveHash,
          station: {
            state: "completed", deadline: fixture.batch.quote.deadline.toString(),
            submission: { sponsorNonce: "0", transactionHash: approveHash }, replacement: null,
            completion: { outcome: "included", transactionHash: approveHash, blockNumber: "1000", sidCollected: "2000001", paxSpent: "21000" },
          },
        };
      default: throw new Error(`unexpected ${method}`);
    }
  });
  window.confirm = (message) => {
    consents.push(String(message));
    return true;
  };
  const cert = readFileSync(new URL("./fixtures/localhost-cert.pem", import.meta.url), "utf8");
  const key = readFileSync(new URL("./fixtures/localhost-key.pem", import.meta.url), "utf8");
  const quoteServer = createSecureServer({ cert, key }, async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const document = JSON.parse(body) as { account: string; nonce: string; calls: unknown[]; maxTokenAmount: string; gasCost: string };
    assert.equal(request.url, "/quote");
    assert.equal(document.account, account);
    assert.equal(document.nonce, quotedCalls.length.toString());
    assert.equal(document.maxTokenAmount, "2100000");
    assert.equal(document.gasCost, "21000");
    quotedCalls.push(document.calls);
    const quote = {
      ...fixture.batch.quote, sponsor: relayer.address.toLowerCase(),
      quoteNonce: BigInt(quotedCalls.length), gasCost: BigInt(document.gasCost),
    };
    const digest = sdk.gasQuoteDigest(fixture.batch.chainId, account, quote);
    assert.ok(digest.ok);
    const relayerSignature = await relayer.sign({ hash: digest.value as `0x${string}` });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ quote, relayerSignature, feeDenom: "sidiora" }, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value));
  });
  const nodeCalls: string[] = [];
  const hostedCalls: string[] = [];
  const node = createServer(async (request, response) => {
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/");
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const document = JSON.parse(body) as { id: string; method: string; params: unknown[] };
    nodeCalls.push(document.method);
    let result: unknown;
    switch (document.method) {
      case "px_resolveAccount":
        assert.deepEqual(document.params, [account]);
        result = { bound: true, evm_address: account, layerx_did: `did:layerx:${"55".repeat(32)}`, layerx_account: "55".repeat(32) };
        break;
      case "pax_sequencerReceipt":
        assert.deepEqual(document.params, [approveHash]);
        result = committedReceipt;
        break;
      case "px_getReceiptKeys":
        assert.deepEqual(document.params, []);
        result = { keys: [committedRecording.pinnedKey] };
        break;
      case "eth_getRawTransactionByHash":
        assert.deepEqual(document.params, [approveHash]);
        result = committedRecording.rawTransaction;
        break;
      default: throw new Error(`unexpected node method ${document.method}`);
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: document.id, result }));
  });
  const gateway = createServer(async (request, response) => {
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/");
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const document = JSON.parse(body) as { id: string; method: string; params: unknown[] };
    hostedCalls.push(document.method);
    assert.equal(NODE_ROOT_METHODS.has(document.method), false, "no node-root method may reach the hosted gateway");
    assert.equal(document.method, "eth_getTransactionReceipt");
    assert.ok([approveHash, writeHash].includes(String(document.params[0])));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: document.id, result: null }));
  });
  async function listen(server: Server): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address !== null && typeof address !== "string");
    return address.port;
  }
  const environment = {
    PAXEER_GAS_STATION_QUOTE_URL: "",
    PAXEER_GAS_STATION_CHAIN_ID: fixture.batch.chainId.toString(),
    PAXEER_GAS_STATION_SPONSOR: relayer.address,
    PAXEER_GAS_STATION_PAYMASTER: fixture.paymaster,
    LAYERX_GATEWAY_URL: "",
    LAYERX_NODE_ENDPOINT: "",
  };
  const previous = Object.fromEntries(Object.keys(environment).map((name) => [name, process.env[name]]));
  const previousCertificates = getCACertificates("default");
  try {
    environment.PAXEER_GAS_STATION_QUOTE_URL = `https://127.0.0.1:${await listen(quoteServer)}/quote`;
    environment.LAYERX_GATEWAY_URL = `http://127.0.0.1:${await listen(gateway)}`;
    environment.LAYERX_NODE_ENDPOINT = `http://127.0.0.1:${await listen(node)}/`;
    assert.notEqual(environment.LAYERX_NODE_ENDPOINT, `${environment.LAYERX_GATEWAY_URL}/`);
    setDefaultCACertificates([...previousCertificates, cert]);
    Object.assign(process.env, environment);
    assert.equal(wallet.chooseWalletFee("sidiora", "2.1"), true);
    const outcome = await launchpad.sendWithApproval(account, { kind: "buy", order }, () => {
      assert.equal(receiptChecks, 2);
      return writeCall;
    }, (active) => approving.push(active));
    assert.deepEqual(outcome, { outcome: "sent", transactionHash: writeHash });
    assert.deepEqual(nodeCalls.filter((method) => method === "px_resolveAccount"), ["px_resolveAccount", "px_resolveAccount"]);
    assert.deepEqual(nodeCalls.toSorted(), [
      "eth_getRawTransactionByHash", "pax_sequencerReceipt", "px_getReceiptKeys", "px_resolveAccount", "px_resolveAccount",
    ]);
    assert.deepEqual(hostedCalls.filter((method) => NODE_ROOT_METHODS.has(method)), []);
    const expected = [approveCall, writeCall].map((call) => [{ ...call, value: call.value.toString() }]);
    assert.deepEqual(quotedCalls, expected);
    assert.deepEqual(submissions.map((request) => request.construction.calls), expected);
    assert.deepEqual(submissions.map((request) => request.construction.quote.quoteNonce), ["1", "2"]);
    assert.equal(consents.length, 2);
    assert.equal(methods.filter((method) => method === "paxeer_submitSponsored").length, 2);
    assert.deepEqual(events, ["approve", "approve-pending", "approve-mined", "write"]);
    assert.deepEqual(approving, [true, false]);
    assert.ok(!methods.includes("eth_sendTransaction"));
  } finally {
    wallet.chooseWalletFee("paxeer", "");
    delete (globalThis as { window?: unknown }).window;
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    setDefaultCACertificates(previousCertificates);
    await Promise.all([quoteServer, gateway, node].map((server) => new Promise<void>((resolve, reject) => {
      if (!server.listening) return resolve();
      server.close((error) => error === undefined ? resolve() : reject(error));
      server.closeAllConnections();
    })));
  }
}

test(launchpad_sponsored_fee_sends_the_approve_then_the_write);

async function malformed_sponsored_quote_is_refused_at_review() {
  const malformed = { ...(await quoteFixture()), batch: null } as unknown as SidioraGasQuote;
  assert.equal(wallet.sidioraQuotePresentation(malformed), undefined);
  assert.deepEqual(await wallet.sendWalletSponsoredBatch(malformed, "invalid"), { outcome: "rejected" });
}

test(malformed_sponsored_quote_is_refused_at_review);
