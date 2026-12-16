// Chain config tests: chain 125, one explorer base for the chain object and paxscan links, RPC env list.
// Run via `pnpm test` — uses node:test + tsx loader (no Jest/Vitest required).

import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const CHAIN_PATH = path.join(ROOT, "packages/paxeer-backend/src/core/chain.ts");
const URLS_PATH = path.join(
  ROOT,
  "packages/paxeer-backend/src/core/paxscan/urls.ts",
);

const ENV_KEYS = [
  "NEXT_PUBLIC_PAXSCAN_BASE_URL",
  "NEXT_PUBLIC_PAXEER_RPC_URLS",
  "NEXT_PUBLIC_PAXEER_RPC_URL",
] as const;

/** Load chain + paxscan urls in a fresh process with the given env; prints the values as JSON. */
function loadWith(
  overrides: Partial<Record<(typeof ENV_KEYS)[number], string>>,
) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "https://gateway.example";
  Object.assign(env, overrides);
  const script = `
    const { paxeerChain } = require(${JSON.stringify(CHAIN_PATH)});
    const { nativeChains } = require("./packages/paxeer-backend/src/nativeMetadata.ts");
    const [chain] = nativeChains();
    const { paxscanTxUrl, paxscanAddressUrl, paxscanTokenUrl, paxscanBlockUrl, paxscanSearchUrl } = require(${JSON.stringify(URLS_PATH)});
    process.stdout.write(JSON.stringify({
      id: paxeerChain.id,
      explorer: paxeerChain.blockExplorers.default.url,
      rpc: paxeerChain.rpcUrls.default.http,
      native: chain.network_infos.block_explorer_url,
      row: chain.explorer_base_url,
      network: chain.network_infos.explorer_base_url,
      tx: paxscanTxUrl("0x" + "ab".repeat(32)),
      address: paxscanAddressUrl("0x" + "cd".repeat(20)),
      token: paxscanTokenUrl("0x" + "cd".repeat(20)),
      block: paxscanBlockUrl(123),
      search: paxscanSearchUrl("PAX & USD"),
    }));`;
  return spawnSync(process.execPath, ["--import", "tsx", "-e", script], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });
}

function checkExplorer(loaded: Record<string, unknown>, base: string) {
  assert.equal(loaded.explorer, base);
  assert.equal(loaded.native, base);
  assert.equal(loaded.row, base);
  assert.equal(loaded.network, base);
  assert.equal(loaded.tx, `${base}/tx/0x${"ab".repeat(32)}`);
  assert.equal(loaded.address, `${base}/address/0x${"cd".repeat(20)}`);
  assert.equal(loaded.token, `${base}/token/0x${"cd".repeat(20)}`);
  assert.equal(loaded.block, `${base}/block/123`);
  assert.equal(loaded.search, `${base}/search-results?q=PAX%20%26%20USD`);
}

describe("chain config", () => {
  it("defaultsToMainnetExplorer", () => {
    const run = loadWith({});
    assert.equal(run.status, 0, run.stderr);
    const loaded = JSON.parse(run.stdout);
    assert.equal(loaded.id, 125);
    checkExplorer(loaded, "https://paxscan.io/explorer");
  });

  it("explorerOverrideFeedsChainAndLinks", () => {
    const run = loadWith({
      NEXT_PUBLIC_PAXSCAN_BASE_URL: "https://explorer.example",
    });
    assert.equal(run.status, 0, run.stderr);
    const loaded = JSON.parse(run.stdout);
    assert.equal(loaded.id, 125);
    checkExplorer(loaded, "https://explorer.example");
  });

  it("keepsNestedExplorerPrefixWithoutTrailingSlashes", () => {
    const run = loadWith({
      NEXT_PUBLIC_PAXSCAN_BASE_URL: "http://localhost:8080/chain/scan///",
    });
    assert.equal(run.status, 0, run.stderr);
    checkExplorer(JSON.parse(run.stdout), "http://localhost:8080/chain/scan");
  });

  it("invalidExplorerFailsNamingTheVariable", () => {
    for (const bad of [
      "paxscan.io",
      "ftp://paxscan.io",
      "https://paxscan.io/path?query",
      "https://paxscan.io/path#fragment",
      "https://paxscan.io/path?",
      "https://paxscan.io/path#",
      "https://user@paxscan.io/path",
      "https://:password@paxscan.io/path",
    ]) {
      const run = loadWith({ NEXT_PUBLIC_PAXSCAN_BASE_URL: bad });
      assert.notEqual(run.status, 0, bad);
      assert.match(run.stderr, /NEXT_PUBLIC_PAXSCAN_BASE_URL/, bad);
    }
  });

  it("rpcUrlsComeFromEnvList", () => {
    const run = loadWith({
      NEXT_PUBLIC_PAXEER_RPC_URLS: "https://a.example,https://b.example",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout).rpc, [
      "https://a.example",
      "https://b.example",
    ]);
  });
});
