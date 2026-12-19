import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import * as http from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  HISTORY_DEFAULT_LIMIT,
  JsonRpcClient,
  JsonRpcError,
  PxClient,
  decodeHistoryAssetMetadata,
  historyAccount,
  decodePaxeerHistoryPage,
  decodeUnifiedHistoryPage,
  historyParams,
  PX_MAXIMUM_JOINED_ASSETS,
  PX_METHODS,
  decodePxAccountBalances,
  decodePxAccountJoin,
  decodePxAssetTable,
  decodePxNetworkHead,
  decodePxReceiptKeys,
  decodePxResolvedIdentities,
  pxAccountKey,
  pxOptionalQuantity,
  pxQuantity,
} from "../src/index.js";

const gatewayPxMethods = (JSON.parse(readFileSync(new URL(
  "../../../../../../services/platform/hosted/gateway/openrpc.json", import.meta.url,
), "utf8")) as { methods: { name: string }[] }).methods
  .map(({ name }) => name).filter(name => name.startsWith("px_"));

const ACCOUNT = "bb".repeat(32);
const DID = `did:layerx:${"aa".repeat(32)}`;
const EVM = `0x${"11".repeat(20)}`;
const NATIVE = "cc".repeat(32);
const UNJOINED = "dd".repeat(32);

assert.equal(pxAccountKey(EVM.toUpperCase()), EVM);
assert.equal(pxAccountKey(` ${DID.toUpperCase()} `), DID);
assert.equal(pxAccountKey(ACCOUNT.toUpperCase()), ACCOUNT);
for (const refused of [
  "",
  "0x",
  `0x${"11".repeat(19)}`,
  "did:layerx:zz",
  `did:paxeer:${"aa".repeat(32)}`,
  "bb".repeat(31),
  "agent:did:layerx:alice:main",
]) {
  assert.throws(() => pxAccountKey(refused));
}

assert.equal(pxQuantity("500000"), 500000n);
assert.equal(pxQuantity("0x1e"), 30n);
assert.equal(pxQuantity("0X1E"), 30n);
assert.equal(pxQuantity(0), 0n);
assert.equal(pxQuantity(16), 16n);
assert.equal(
  pxQuantity("340282366920938463463374607431768211455"),
  340282366920938463463374607431768211455n,
);
for (const refused of [
  "",
  "0x",
  "-1",
  "1.5",
  "007",
  "0xgg",
  `0x${"f".repeat(65)}`,
  (1n << 256n).toString(),
  1.5,
  -1,
  null,
  true,
  {},
]) {
  assert.throws(() => pxQuantity(refused));
}
assert.equal(pxOptionalQuantity(null), null);
assert.equal(pxOptionalQuantity("0x00"), 0n);

const identities = {
  evm_address: EVM,
  pax_address: "pax1qq7p8m4nfz0k7h8s2v9d3l6c5x4b3n2m1q0w9e",
  layerx_did: DID,
  layerx_account: ACCOUNT,
  bound: true,
};
const custody = {
  asset_id: NATIVE,
  denom: "ulxp",
  pointer: `0x${"22".repeat(20)}`,
  enabled: true,
  paused: false,
  minimum_deposit: "1000",
  custody_cap: "100000000000",
  custodied: "500000",
  released: "0",
  pending: "0",
};
const balances = {
  account: identities,
  balances: [
    {
      asset_id: NATIVE,
      denom: "ulxp",
      custody,
      paxeer: { denom: "ulxp", amount: "0x1e" },
      layerx: { balance: "12" },
    },
    {
      asset_id: UNJOINED,
      denom: null,
      custody: null,
      paxeer: null,
      layerx: null,
    },
  ],
  joined_limit: 16,
};

function px_amounts_decode_up_to_uint256() {
  const sdkPackage = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  assert.equal(sdkPackage.scripts.test, "npm run test:ci");
  assert.equal(sdkPackage.scripts["test:ci"], "npm run build && node scripts/run-tests.mjs ci");
  assert.equal(sdkPackage.scripts["test:self-contained"], "npm run build && node scripts/run-tests.mjs self-contained");
  const testRunner = readFileSync(
    new URL("../../scripts/run-tests.mjs", import.meta.url),
    "utf8",
  );
  assert.match(testRunner, /selected = \["ai-market\.test\.ts"\];/u);
  assert.match(
    testRunner,
    /case "self-contained":\s+selected = discovered\.filter\(\(name\) => !special\.includes\(name\)\);/u,
  );
  assert.ok(
    !Object.values(sdkPackage.sdkTestRequirements)
      .flat()
      .includes("ai-market.test.ts"),
  );
  assert.ok(
    readFileSync(new URL("../../test/ai-market.test.ts", import.meta.url), "utf8")
      .length > 0,
  );
  const amounts = [0n, 1n << 128n, 1n << 200n, (1n << 256n) - 1n];
  const accepted = amounts.flatMap((amount) =>
    [amount.toString(), `0x${amount.toString(16)}`].map((quantity) => ({
      quantity,
      expected: amount.toString(),
      balances: {
        ...balances,
        balances: [
          {
            ...balances.balances[0]!,
            custody: { ...custody, custody_cap: quantity },
            paxeer: { denom: "ulxp", amount: quantity },
          },
        ],
      },
      assets: {
        assets: [
          {
            asset_id: NATIVE,
            layerx: null,
            paxeer: { ...custody, custody_cap: quantity },
          },
        ],
        joined_limit: 16,
      },
    })),
  );
  for (const entry of accepted) {
    const expected = BigInt(entry.expected);
    assert.equal(pxQuantity(entry.quantity), expected);
    const row = decodePxAccountBalances(entry.balances).balances[0]!;
    assert.equal(row.paxeer?.amount, expected);
    assert.equal(row.custody?.custodyCap, expected);
    assert.equal(
      decodePxAssetTable(entry.assets).assets[0]!.paxeer?.custodyCap,
      expected,
    );
  }

  const overflow = 1n << 256n;
  const invalidQuantities = [overflow.toString(), `0x${overflow.toString(16)}`];
  const invalidBalances = invalidQuantities.flatMap((quantity) => [
    {
      ...balances,
      balances: [
        {
          ...balances.balances[0]!,
          paxeer: { denom: "ulxp", amount: quantity },
        },
      ],
    },
    {
      ...balances,
      balances: [
        {
          ...balances.balances[0]!,
          custody: { ...custody, custody_cap: quantity },
        },
      ],
    },
  ]);
  const invalidAssets = invalidQuantities.map((quantity) => ({
    assets: [
      {
        asset_id: NATIVE,
        layerx: null,
        paxeer: { ...custody, custody_cap: quantity },
      },
    ],
    joined_limit: 16,
  }));
  const invalidCounts = [
    (1n << 64n).toString(),
    `0x${(1n << 64n).toString(16)}`,
  ].map((joined_limit) => ({ ...balances, joined_limit }));
  for (const value of invalidQuantities)
    assert.throws(() => pxQuantity(value), {
      message: "Invalid gateway quantity",
    });
  for (const value of invalidBalances)
    assert.throws(() => decodePxAccountBalances(value), {
      message: "Invalid gateway quantity",
    });
  for (const value of invalidAssets)
    assert.throws(() => decodePxAssetTable(value), {
      message: "Invalid gateway quantity",
    });
  for (const value of invalidCounts)
    assert.throws(() => decodePxAccountBalances(value), {
      message: "Invalid gateway count",
    });
  assert.equal(
    decodePxAccountBalances({
      ...balances,
      joined_limit: ((1n << 64n) - 1n).toString(),
    }).joinedLimit,
    (1n << 64n) - 1n,
  );

  const script = `
import json
import sys
from layerx_sdk.px import px_quantity, decode_px_account_balances, decode_px_asset_table

document = json.load(sys.stdin)
decoded = []
for entry in document["accepted"]:
    row = decode_px_account_balances(entry["balances"]).balances[0]
    asset = decode_px_asset_table(entry["assets"]).assets[0].paxeer
    decoded.append([str(px_quantity(entry["quantity"])), str(row.paxeer.amount), str(row.custody.custody_cap), str(asset.custody_cap)])
    assert px_quantity(int(entry["expected"])) == int(entry["expected"])
errors = []
for group, decoder in [("invalidQuantities", px_quantity), ("invalidBalances", decode_px_account_balances), ("invalidAssets", decode_px_asset_table), ("invalidCounts", decode_px_account_balances)]:
    for value in document[group]:
        try:
            decoder(value)
        except ValueError as error:
            errors.append(str(error))
        else:
            raise AssertionError("invalid gateway input accepted")
try:
    px_quantity(1 << 256)
except ValueError as error:
    assert str(error) == "invalid-px-quantity"
else:
    raise AssertionError("uint256 overflow accepted")
print(json.dumps({"decoded": decoded, "errors": errors}))
`;
  const result = spawnSync("python3", ["-B", "-c", script], {
    env: {
      ...process.env,
      PYTHONPATH: fileURLToPath(new URL("../../../python/", import.meta.url)),
      PYTHONDONTWRITEBYTECODE: "1",
    },
    input: JSON.stringify({
      accepted,
      invalidQuantities,
      invalidBalances,
      invalidAssets,
      invalidCounts,
    }),
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    decoded: accepted.map(({ expected }) => [
      expected,
      expected,
      expected,
      expected,
    ]),
    errors: [
      ...new Array<string>(
        invalidQuantities.length +
          invalidBalances.length +
          invalidAssets.length,
      ).fill("invalid-px-quantity"),
      ...invalidCounts.map(() => "invalid-px-count"),
    ],
  });
}

await test(px_amounts_decode_up_to_uint256);

async function px_receipt_keys_keep_full_range_heights_from_a_raw_node_answer() {
  // Keep the node's uint64 JSON tokens in raw bytes, never JS numbers.
  const nodeAnswer = Buffer.from(
    `{"jsonrpc":"2.0","id":"1","result":{"keys":[` +
      `{"keyId":"0x${"11".repeat(32)}","publicKey":"0x${"22".repeat(32)}","firstHeight":1,"lastHeight":9223372036854775807},` +
      `{"keyId":"0x${"33".repeat(32)}","publicKey":"0x${"44".repeat(32)}","firstHeight":9007199254740993,"lastHeight":18446744073709551615}]}}`,
    "utf8",
  );
  const overflowAnswer = Buffer.from(
    nodeAnswer.toString("utf8").replace(
      "18446744073709551615",
      "18446744073709551616",
    ),
    "utf8",
  );
  const node = http.createServer((request, response) => {
    request.resume();
    const answer = request.url === "/overflow" ? overflowAnswer : nodeAnswer;
    response.writeHead(200, {
      "Content-Type": "application/json",
      "Content-Length": answer.length,
    });
    response.end(answer);
  });
  node.listen(0, "127.0.0.1");
  await once(node, "listening");
  const address = node.address();
  assert(address !== null && typeof address === "object");
  const endpoint = `http://127.0.0.1:${address.port}`;
  try {
    const keys = await new PxClient({ endpoint }).getReceiptKeys();
    assert.deepEqual(keys, [
      {
        keyId: "11".repeat(32),
        publicKey: "22".repeat(32),
        firstHeight: 1n,
        lastHeight: 9223372036854775807n,
      },
      {
        keyId: "33".repeat(32),
        publicKey: "44".repeat(32),
        firstHeight: 9007199254740993n,
        lastHeight: 18446744073709551615n,
      },
    ]);
    await assert.rejects(
      new PxClient({ endpoint: `${endpoint}/overflow` }).getReceiptKeys(),
      { message: "Invalid gateway count" },
    );
  } finally {
    node.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      node.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

await test(px_receipt_keys_keep_full_range_heights_from_a_raw_node_answer);

const decoded = decodePxAccountBalances(balances);
assert.equal(decoded.account.evmAddress, EVM);
assert.equal(decoded.account.layerxDid, DID);
assert.equal(decoded.account.layerxAccount, ACCOUNT);
assert.equal(decoded.account.bound, true);
assert.equal(decoded.joinedLimit, 16n);
assert.equal(decoded.balances.length, 2);

const joined = decoded.balances[0]!;
assert.equal(joined.assetId, NATIVE);
assert.equal(joined.denom, "ulxp");
assert.equal(joined.paxeer?.amount, 30n);
assert.equal(joined.paxeer?.denom, "ulxp");
assert.equal(joined.custody?.custodied, 500000n);
assert.equal(joined.custody?.pending, 0n);
assert.equal(joined.custody?.enabled, true);
assert.equal(joined.custody?.paused, false);
assert.deepEqual(joined.layerx, { balance: "12" });

const unknownRow = decoded.balances[1]!;
assert.equal(unknownRow.denom, null);
assert.notEqual(unknownRow.denom, "");
assert.equal(unknownRow.custody, null);
assert.equal(unknownRow.paxeer, null);
assert.notEqual(unknownRow.paxeer, 0n);
assert.equal(unknownRow.layerx, null);
assert.notEqual(unknownRow.layerx, 0n);

assert.throws(() =>
  decodePxAccountBalances({
    ...balances,
    balances: [{ asset_id: NATIVE, denom: null, custody: null, paxeer: null }],
  }),
);
assert.throws(() =>
  decodePxAccountBalances({ ...balances, joined_limit: null }),
);
assert.throws(() =>
  decodePxAccountBalances({ account: identities, joined_limit: 16 }),
);
assert.throws(() =>
  decodePxResolvedIdentities({ ...identities, bound: "true" }),
);
assert.throws(() =>
  decodePxResolvedIdentities({
    ...identities,
    evm_address: `0x${"11".repeat(32)}`,
  }),
);
assert.equal(
  decodePxResolvedIdentities({
    ...identities,
    evm_address: null,
    layerx_account: null,
    bound: false,
  }).evmAddress,
  null,
);
assert.equal(PX_MAXIMUM_JOINED_ASSETS, 1024);
assert.throws(() =>
  decodePxAccountBalances({
    ...balances,
    balances: new Array<unknown>(PX_MAXIMUM_JOINED_ASSETS + 1).fill(
      balances.balances[1],
    ),
  }),
);

const join = decodePxAccountJoin({
  account: identities,
  paxeer: { address: EVM, balance: "0x0de0b6b3a7640000", nonce: "0x07" },
  layerx: { sequence: "3" },
});
assert.equal(join.paxeer?.balance, 1000000000000000000n);
assert.equal(join.paxeer?.nonce, 7n);
assert.deepEqual(join.layerx, { sequence: "3" });
const halfJoin = decodePxAccountJoin({
  account: identities,
  paxeer: null,
  layerx: null,
});
assert.equal(halfJoin.paxeer, null);
assert.equal(halfJoin.layerx, null);

const assets = decodePxAssetTable({
  assets: [
    { asset_id: NATIVE, layerx: { symbol: "LXP" }, paxeer: custody },
    { asset_id: UNJOINED, layerx: null, paxeer: null },
  ],
  joined_limit: 16,
});
assert.equal(assets.joinedLimit, 16n);
assert.equal(assets.assets[0]!.paxeer?.denom, "ulxp");
assert.equal(assets.assets[1]!.paxeer, null);
assert.equal(assets.assets[1]!.layerx, null);

const networkDocument = {
  network_id: "eip155:125",
  paxeer: { chain_id: "0x7d", latest_block: "0x2b67" },
  consensus: {
    latest_height: "11110",
    latest_block_hash: "12".repeat(32),
    latest_app_hash: "34".repeat(32),
    catching_up: false,
  },
};
const maximumHeight = "18446744073709551615";
const networkDocuments = [
  networkDocument,
  {
    ...networkDocument,
    consensus: { ...networkDocument.consensus, latest_height: "0" },
    layerx: { node_info: null },
  },
  {
    ...networkDocument,
    consensus: { ...networkDocument.consensus, latest_height: "0x2b67" },
    layerx: null,
  },
  {
    ...networkDocument,
    paxeer: { chain_id: 125, latest_block: maximumHeight },
    consensus: { ...networkDocument.consensus, latest_height: maximumHeight },
  },
];
function networkCases() {
  const document = {
    network_id: "eip155:125",
    paxeer: { chain_id: "0x7d", latest_block: 16 },
    consensus: { ...networkDocument.consensus, latest_height: 9 },
  };
  const network = decodePxNetworkHead(document);
  assert.deepEqual(network, {
    networkId: "eip155:125",
    paxeer: { chainId: 125n, latestBlock: 16n },
    layerx: null,
    latestCommittedHeight: 9n,
  });
  assert.throws(
    () =>
      decodePxNetworkHead({
        ...document,
        consensus: null,
        reason: "consensus_unavailable",
      }),
    { message: "Gateway consensus unavailable" },
  );
  assert.throws(
    () =>
      decodePxNetworkHead({
        ...document,
        consensus: { ...document.consensus, latest_height: 17 },
      }),
    { message: "Invalid gateway finality" },
  );
  assert.throws(() => decodePxNetworkHead({ ...document, anchor: null }), {
    message: "Invalid gateway finality",
  });
}
await test(networkCases);

const invalidNetworks: readonly {
  readonly value: unknown;
  readonly ts: string;
  readonly py: string;
}[] = [
  {
    value: {
      network_id: networkDocument.network_id,
      paxeer: networkDocument.paxeer,
      layerx: null,
      anchor: null,
    },
    ts: "Incomplete gateway document",
    py: "incomplete-px-document",
  },
  {
    value: {
      ...networkDocument,
      consensus: null,
      reason: "consensus_unavailable",
    },
    ts: "Gateway consensus unavailable",
    py: "px-consensus-unavailable",
  },
  {
    value: { ...networkDocument, consensus: {} },
    ts: "Incomplete gateway document",
    py: "incomplete-px-document",
  },
  {
    value: { ...networkDocument, anchor: null },
    ts: "Invalid gateway finality",
    py: "invalid-px-finality",
  },
  {
    value: {
      ...networkDocument,
      consensus: { ...networkDocument.consensus, latest_height: "11112" },
    },
    ts: "Invalid gateway finality",
    py: "invalid-px-finality",
  },
  {
    value: { ...networkDocument, paxeer: { chain_id: "0x7d" } },
    ts: "Incomplete gateway document",
    py: "incomplete-px-document",
  },
  {
    value: { ...networkDocument, network_id: "" },
    ts: "Invalid gateway text",
    py: "invalid-px-text",
  },
  ...[null, true, -1, 1.5, "-1", "01", "18446744073709551616"].map(
    (height) => ({
      value: {
        ...networkDocument,
        consensus: { ...networkDocument.consensus, latest_height: height },
      },
      ts:
        height === "18446744073709551616"
          ? "Invalid gateway count"
          : "Invalid gateway quantity",
      py:
        height === "18446744073709551616"
          ? "invalid-px-count"
          : "invalid-px-quantity",
    }),
  ),
];

await test("network_finality_from_commit", () => {
  const network = decodePxNetworkHead(networkDocument);
  assert.deepEqual(network, {
    networkId: "eip155:125",
    paxeer: { chainId: 125n, latestBlock: 11111n },
    layerx: null,
    latestCommittedHeight: 11110n,
  });
  assert.equal("anchor" in network, false);
  assert.equal(Object.isFrozen(network), true);
  assert.equal(Object.isFrozen(network.paxeer), true);
  assert.equal(
    decodePxNetworkHead(networkDocuments[1]).latestCommittedHeight,
    0n,
  );
  assert.deepEqual(decodePxNetworkHead(networkDocuments[1]).layerx, {
    node_info: null,
  });
  assert.equal(decodePxNetworkHead(networkDocuments[2]).layerx, null);
  assert.equal(
    decodePxNetworkHead(networkDocuments[2]).latestCommittedHeight,
    11111n,
  );
  assert.equal(
    decodePxNetworkHead(networkDocuments[3]).latestCommittedHeight,
    18446744073709551615n,
  );
  for (const { value, ts } of invalidNetworks)
    assert.throws(() => decodePxNetworkHead(value), { message: ts });
  assert.throws(
    () =>
      decodePxNetworkHead({
        ...networkDocument,
        consensus: {
          ...networkDocument.consensus,
          latest_height: Number.MAX_SAFE_INTEGER + 1,
        },
      }),
    { message: "Invalid gateway quantity" },
  );
});

function px_network_head_carries_the_commit_finality_and_no_anchor() {
  const network = decodePxNetworkHead(networkDocument);
  assert.deepEqual(network, {
    networkId: "eip155:125",
    paxeer: { chainId: 125n, latestBlock: 11111n },
    layerx: null,
    latestCommittedHeight: 11110n,
  });
  assert.equal("anchor" in network, false);
  assert.equal(Object.isFrozen(network), true);
  assert.equal(Object.isFrozen(network.paxeer), true);
  assert.equal(
    decodePxNetworkHead(networkDocuments[1]).latestCommittedHeight,
    0n,
  );
  assert.equal(
    decodePxNetworkHead(networkDocuments[2]).latestCommittedHeight,
    11111n,
  );
  assert.equal(
    decodePxNetworkHead(networkDocuments[3]).latestCommittedHeight,
    18446744073709551615n,
  );
  for (const anchor of [
    null,
    undefined,
    {
      latest_finalized_batch: "11110",
      status: 3,
      status_name: "finalized",
      status_ladder: { "3": "finalized" },
    },
  ]) {
    assert.throws(() => decodePxNetworkHead({ ...networkDocument, anchor }), {
      message: "Invalid gateway finality",
    });
  }
  for (const { value, ts } of invalidNetworks)
    assert.throws(() => decodePxNetworkHead(value), { message: ts });
}

await test(px_network_head_carries_the_commit_finality_and_no_anchor);

async function px_methods_list_is_the_hosted_gateway_px_set() {
  assert.deepEqual(PX_METHODS, [
    "px_resolveAccount",
    "px_getAccount",
    "px_getBalances",
    "px_listAssets",
    "px_getNetwork",
    "px_getReceiptKeys",
    "px_getHistory",
    "px_getUnifiedHistory",
    "px_getInferenceRooms",
    "px_getInferenceRoom",
    "px_getInferenceDeal",
    "px_getInferencePeer",
    "px_getInferenceReceipts",
    "px_register",
    "px_getCommit",
    "px_getValidators",
    "px_getSequenceBatch",
    "px_requestFunds",
    "px_listHolderRecords",
    "px_openSession",
    "px_getCapabilities",
    "px_getRouteCatalogue",
  ]);
  assert.deepEqual([...PX_METHODS].sort(), [...gatewayPxMethods].sort());
  const client = new PxClient({ endpoint: "http://127.0.0.1:1/" });
  const call = Reflect.get(client, "call");
  assert.equal(typeof call, "function");
  for (const method of [
    ...PX_METHODS.map((name) => name.replace(/^px_/u, "lx_")),
    "lx_getNodeInfo",
    "lx_getSequence",
  ]) {
    assert.equal(
      PX_METHODS.some((name) => name === method),
      false,
    );
    assert.throws(
      () => decodePxNetworkHead({ ...networkDocument, [method]: null }),
      { message: "Invalid gateway network field" },
    );
    await assert.rejects(() => Reflect.apply(call, client, [method, []]), {
      message: "Invalid gateway method",
    });
  }
}

await test(px_methods_list_is_the_hosted_gateway_px_set);

const receiptFixture = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../../sdk/platform/conformance/fixtures/sequencer-receipt-v1.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as {
  cases: { pinnedKey: { publicKey: string } }[];
};
assert.ok(receiptFixture.cases[0]);
const publicKey = receiptFixture.cases[0].pinnedKey.publicKey.slice(2);
const receiptKey = {
  keyId: `0x${Buffer.alloc(32, 11).toString("hex")}`,
  publicKey: `0x${publicKey}`,
  firstHeight: 100,
  lastHeight: 199,
};
const rotatedKey = {
  ...receiptKey,
  keyId: `0x${Buffer.alloc(32, 12).toString("hex")}`,
  firstHeight: 200,
  lastHeight: maximumHeight,
};
const receiptKeyCases = [
  { keys: [] },
  { keys: [receiptKey, rotatedKey] },
  { keys: [receiptKey, { ...rotatedKey, firstHeight: "100" }] },
  { keys: [{ ...receiptKey, firstHeight: 0, lastHeight: 0 }] },
];
const invalidReceiptKeys: readonly {
  readonly value: unknown;
  readonly ts: string;
  readonly py: string;
}[] = [
  ...[
    null,
    {},
    [],
    [receiptKey],
    { keys: null },
    { keys: {} },
    { keys: [], extra: 1 },
    "keys",
  ].map((value) => ({
    value,
    ts: "Invalid gateway receipt keys",
    py: "invalid-px-receipt-keys",
  })),
  {
    value: { keys: [null] },
    ts: "Invalid gateway document",
    py: "invalid-px-document",
  },
  ...[
    {},
    ...Object.keys(receiptKey).map((field) =>
      Object.fromEntries(
        Object.entries(receiptKey).filter(([key]) => key !== field),
      ),
    ),
  ].map((entry) => ({
    value: { keys: [entry] },
    ts: "Incomplete gateway document",
    py: "incomplete-px-document",
  })),
  {
    value: { keys: [{ ...receiptKey, extra: 1 }] },
    ts: "Invalid gateway receipt key",
    py: "invalid-px-receipt-key",
  },
  {
    value: { keys: [receiptKey, receiptKey] },
    ts: "Invalid gateway receipt key",
    py: "invalid-px-receipt-key",
  },
  {
    value: { keys: [{ ...receiptKey, firstHeight: "200" }] },
    ts: "Invalid gateway receipt key range",
    py: "invalid-px-receipt-key-range",
  },
  ...["keyId", "publicKey"].flatMap((field) =>
    [
      null,
      "00".repeat(32),
      "!".repeat(66),
      `0x${"0b".repeat(31)}`,
      `0x${"0b".repeat(33)}`,
      receiptKey.keyId.slice(0, -1),
      Buffer.alloc(32, 11).toString("base64"),
      `0x${"gg".repeat(32)}`,
      ` ${receiptKey.keyId}`,
      `${receiptKey.keyId}\n`,
      `${receiptKey.keyId}\r`,
      `${receiptKey.keyId}\r\n`,
    ].map((bytes) => ({
      value: { keys: [{ ...receiptKey, [field]: bytes }] },
      ts: "Invalid gateway receipt key bytes",
      py: "invalid-px-receipt-key-bytes",
    })),
  ),
  ...["keyId", "publicKey"].map((field) => ({
    value: { keys: [{ ...receiptKey, [field]: `0x${"00".repeat(32)}` }] },
    ts: "Invalid gateway receipt key",
    py: "invalid-px-receipt-key",
  })),
  ...["firstHeight", "lastHeight"].flatMap((field) =>
    [null, true, -1, 1.5, "-1", "01", "18446744073709551616"].map((height) => ({
      value: { keys: [{ ...receiptKey, [field]: height }] },
      ts:
        height === "18446744073709551616"
          ? "Invalid gateway count"
          : "Invalid gateway quantity",
      py:
        height === "18446744073709551616"
          ? "invalid-px-count"
          : "invalid-px-quantity",
    })),
  ),
];

function receipt_keys_shape() {
  assert.deepEqual(PX_METHODS, [
    "px_resolveAccount",
    "px_getAccount",
    "px_getBalances",
    "px_listAssets",
    "px_getNetwork",
    "px_getReceiptKeys",
    "px_getHistory",
    "px_getUnifiedHistory",
    "px_getInferenceRooms",
    "px_getInferenceRoom",
    "px_getInferenceDeal",
    "px_getInferencePeer",
    "px_getInferenceReceipts",
    "px_register",
    "px_getCommit",
    "px_getValidators",
    "px_getSequenceBatch",
    "px_requestFunds",
    "px_listHolderRecords",
    "px_openSession",
    "px_getCapabilities",
    "px_getRouteCatalogue",
  ]);
  assert.deepEqual([...PX_METHODS].sort(), [...gatewayPxMethods].sort());
  const keys = decodePxReceiptKeys(receiptKeyCases[1]);
  assert.deepEqual(keys, [
    { keyId: "0b".repeat(32), publicKey, firstHeight: 100n, lastHeight: 199n },
    {
      keyId: "0c".repeat(32),
      publicKey,
      firstHeight: 200n,
      lastHeight: 18446744073709551615n,
    },
  ]);
  assert.equal(Object.isFrozen(keys), true);
  assert.equal(Object.isFrozen(keys[0]), true);
  assert.deepEqual(decodePxReceiptKeys({ keys: [] }), []);
  assert.equal(decodePxReceiptKeys(receiptKeyCases[2])[1]?.firstHeight, 100n);
  assert.equal(decodePxReceiptKeys(receiptKeyCases[3])[0]?.lastHeight, 0n);
  for (const { value, ts } of invalidReceiptKeys)
    assert.throws(() => decodePxReceiptKeys(value), { message: ts });
  assert.throws(
    () =>
      decodePxReceiptKeys({
        keys: [{ ...receiptKey, lastHeight: Number.MAX_SAFE_INTEGER + 1 }],
      }),
    { message: "Invalid gateway quantity" },
  );
  assert.throws(
    () =>
      decodePxReceiptKeys({
        keys: [
          receiptKey,
          {
            ...receiptKey,
            keyId: "0x" + receiptKey.keyId.slice(2).toUpperCase(),
          },
        ],
      }),
    { message: "Invalid gateway receipt key" },
  );
}

await test(receipt_keys_shape);

function python_px_matches_ts() {
  const script = `
import json
import sys
from dataclasses import FrozenInstanceError
from layerx_sdk.px import PX_METHODS, PxClient, decode_px_network_head, decode_px_receipt_keys

document = json.load(sys.stdin)
assert list(PX_METHODS) == document["methods"]
assert callable(PxClient.get_network)
assert callable(PxClient.get_receipt_keys)
for name in ("get_inference_rooms", "get_inference_room", "get_inference_deal", "get_inference_peer", "get_inference_receipts"):
    assert callable(getattr(PxClient, name))
networks = []
for value in document["networks"]:
    network = decode_px_network_head(value)
    assert not hasattr(network, "anchor")
    networks.append({"networkId": network.network_id, "paxeer": {"chainId": str(network.paxeer.chain_id), "latestBlock": str(network.paxeer.latest_block)}, "layerx": None if network.layerx is None else dict(network.layerx), "latestCommittedHeight": str(network.latest_committed_height)})
    try:
        network.latest_committed_height = 0
    except FrozenInstanceError:
        pass
    else:
        raise AssertionError("mutable network")
keys = []
for value in document["keys"]:
    entries = decode_px_receipt_keys(value)
    assert isinstance(entries, tuple)
    keys.append([{"keyId": key.key_id, "publicKey": key.public_key, "firstHeight": str(key.first_height), "lastHeight": str(key.last_height)} for key in entries])
    for key in entries:
        try:
            key.first_height = 0
        except FrozenInstanceError:
            pass
        else:
            raise AssertionError("mutable key")
for group, decoder in [("invalidNetworks", decode_px_network_head), ("invalidKeys", decode_px_receipt_keys)]:
    for case in document[group]:
        try:
            decoder(case["value"])
        except ValueError as error:
            assert str(error) == case["py"], (str(error), case["py"])
        else:
            raise AssertionError("invalid document accepted")
print(json.dumps({"networks": networks, "keys": keys}))
`;
  const result = spawnSync("python3", ["-B", "-c", script], {
    env: {
      ...process.env,
      PYTHONPATH: fileURLToPath(new URL("../../../python/", import.meta.url)),
      PYTHONDONTWRITEBYTECODE: "1",
    },
    input: JSON.stringify({
      methods: PX_METHODS,
      networks: networkDocuments,
      keys: receiptKeyCases,
      invalidNetworks,
      invalidKeys: invalidReceiptKeys,
    }),
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stderr);
  const expected = {
    networks: networkDocuments.map(decodePxNetworkHead),
    keys: receiptKeyCases.map(decodePxReceiptKeys),
  };
  assert.deepEqual(
    JSON.parse(result.stdout),
    JSON.parse(
      JSON.stringify(expected, (_key, value: unknown) =>
        typeof value === "bigint" ? value.toString() : value,
      ),
    ),
  );
}
await test(python_px_matches_ts);


async function python_px_inference_requests_match_contract() {
  const requests: unknown[] = [];
  const observer = http.createServer(async (request) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/");
    requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    request.socket.destroy();
  });
  observer.listen(0, "127.0.0.1");
  await once(observer, "listening");
  const address = observer.address();
  assert.ok(address && typeof address !== "string");
  const id = "01".repeat(32);
  const script = `
import http.client
import sys
from layerx_sdk.px import PxClient, decode_inference_room, decode_inference_deal, decode_inference_peer, decode_inference_receipt
client = PxClient(sys.argv[1], timeout=5)
identifier = "01" * 32
for method, args in [(client.get_inference_rooms, []), (client.get_inference_room, [identifier]), (client.get_inference_deal, [identifier]), (client.get_inference_peer, [identifier]), (client.get_inference_receipts, [identifier])]:
    try:
        method(*args)
    except http.client.RemoteDisconnected:
        pass
    else:
        raise AssertionError("observer closed without a response")
for method in (client.get_inference_room, client.get_inference_deal, client.get_inference_peer, client.get_inference_receipts):
    for invalid in ("00" * 32, "0x" + identifier, "AB" * 32, " " + identifier, identifier + "\\n"):
        try:
            method(invalid)
        except ValueError as error:
            assert str(error) == "invalid-inference-identifier"
        else:
            raise AssertionError("invalid inference identifier accepted")
for decode in (decode_inference_room, decode_inference_deal, decode_inference_peer, decode_inference_receipt):
    for invalid in (None, [], {}, {"state": True}):
        try:
            decode(invalid)
        except ValueError:
            pass
        else:
            raise AssertionError("incomplete inference document accepted")
`;
  try {
    const child = spawn("python3", ["-B", "-c", script, `http://127.0.0.1:${address.port}`], {
      env: { ...process.env, PYTHONPATH: fileURLToPath(new URL("../../../python/", import.meta.url)) },
      timeout: 30_000,
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    const [code, signal] = await once(child, "close");
    assert.equal(signal, null, stderr);
    assert.equal(code, 0, stderr);
    assert.deepEqual(requests, [
      { method: "px_getInferenceRooms", params: [] },
      { method: "px_getInferenceRoom", params: [id] },
      { method: "px_getInferenceDeal", params: [id] },
      { method: "px_getInferencePeer", params: [id] },
      { method: "px_getInferenceReceipts", params: [id] },
    ].map((entry, index) => ({ jsonrpc: "2.0", id: index + 1, ...entry })));
  } finally {
    observer.closeAllConnections();
    await new Promise<void>((resolve, reject) => observer.close(error => error ? reject(error) : resolve()));
  }
}
await test(python_px_inference_requests_match_contract);

const requests: { readonly method: unknown; readonly params: unknown }[] = [];
const gateway = http.createServer((request, response) => {
  if (request.url !== "/") {
    request.resume();
    response.writeHead(404);
    response.end();
    return;
  }
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  request.on("end", () => {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      jsonrpc: string;
      id: string;
      method: string;
      params: unknown;
    };
    assert.equal(request.method, "POST");
    assert.equal(request.headers["content-type"], "application/json");
    assert.equal(request.url, "/");
    assert.equal(body.jsonrpc, "2.0");
    requests.push({ method: body.method, params: body.params });
    const answer =
      body.method === "px_getBalances"
        ? { jsonrpc: "2.0", id: body.id, result: balances }
        : {
            jsonrpc: "2.0",
            id: body.id,
            error: {
              code: -32001,
              message: "Paxeer read unavailable",
              data: { code: "paxeer_unreachable" },
            },
          };
    const encoded = Buffer.from(JSON.stringify(answer), "utf8");
    response.writeHead(200, {
      "Content-Type": "application/json",
      "Content-Length": encoded.length,
    });
    response.end(encoded);
  });
});
gateway.listen(0, "127.0.0.1");
await once(gateway, "listening");
const address = gateway.address();
assert(
  address !== null && typeof address === "object",
  "gateway listener missing",
);
try {
  for (const suffix of ["/rpc", "/rpc/ws"]) {
    const response: Response = await fetch(`http://127.0.0.1:${address.port}${suffix}`, { method: "POST", body: "{}" });
    assert.equal(response.status, 404);
  }
  assert.equal(requests.length, 0);
  const client = new PxClient({
    endpoint: `http://127.0.0.1:${address.port}`,
  });
  const table = await client.getBalances(ACCOUNT.toUpperCase());
  assert.equal(table.balances.length, 2);
  assert.equal(table.balances[0]!.paxeer?.amount, 30n);
  assert.equal(table.balances[1]!.paxeer, null);
  assert.equal(table.balances[1]!.denom, null);
  assert.deepEqual(requests[0], {
    method: "px_getBalances",
    params: [ACCOUNT],
  });

  await assert.rejects(
    client.getNetwork(),
    (error: unknown) =>
      error instanceof JsonRpcError &&
      error.code === -32001 &&
      error.message === "Paxeer read unavailable" &&
      (error.data as { code: string }).code === "paxeer_unreachable",
  );
  await assert.rejects(
    client.getReceiptKeys(),
    (error: unknown) =>
      error instanceof JsonRpcError &&
      error.code === -32001 &&
      error.message === "Paxeer read unavailable" &&
      (error.data as { code: string }).code === "paxeer_unreachable",
  );
  await assert.rejects(
    client.listAssets(),
    (error: unknown) => error instanceof JsonRpcError && error.code === -32001,
  );
  await assert.rejects(
    client.resolveAccount(DID),
    (error: unknown) => error instanceof JsonRpcError && error.code === -32001,
  );
  await assert.rejects(
    client.getAccount(EVM),
    (error: unknown) => error instanceof JsonRpcError && error.code === -32001,
  );
  assert.deepEqual(
    requests.map((entry) => entry.method),
    [
      "px_getBalances",
      "px_getNetwork",
      "px_getReceiptKeys",
      "px_listAssets",
      "px_resolveAccount",
      "px_getAccount",
    ],
  );
  assert.deepEqual(requests[1]!.params, []);
  assert.deepEqual(requests[2]!.params, []);
  assert.deepEqual(requests[4]!.params, [DID]);
  assert.deepEqual(requests[5]!.params, [EVM]);
} finally {
  gateway.close();
  await once(gateway, "close");
}

assert.throws(() => new PxClient({ endpoint: "http://example.com/" }));
assert.throws(
  () => new PxClient({ endpoint: "https://user:secret@example.com/" }),
);
assert.throws(() => new PxClient({ endpoint: "wss://example.com/" }));
assert.throws(() => new PxClient({ endpoint: "https://example.com/#head" }));
await assert.rejects(
  new PxClient({ endpoint: "http://127.0.0.1:1/" }).getNetwork(),
);
await assert.rejects(
  new PxClient({ endpoint: "https://example.com/" }).getBalances(
    "not-an-account",
  ),
);

async function px_history_routes() {
  // A px_getUnifiedHistory answer recorded from the gateway history read over a
  // loopback indexer store; the gateway's own tests keep it equal to what the
  // gateway answers. Its px_getHistory page is the same rows without `side`.
  const recordedUnified = (
    JSON.parse(
      readFileSync(
        new URL(
          "../../../../../../apps/web/e2e/fixtures/px-get-unified-history.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as {
      result: Record<string, unknown> & { items: Record<string, unknown>[] };
    }
  ).result;
  const EVE = `0x${"ee".repeat(20)}`;
  const CURSOR = "000000000000000c0000000100000000";
  const recordedRows = recordedUnified.items;
  const { accounts: _accounts, ...recordedEnvelope } = recordedUnified;
  const recordedPaxeer = {
    ...recordedEnvelope,
    account: EVE,
    items: recordedRows.map(({ side: _side, ...row }) => row),
  };

  assert.deepEqual(historyParams(EVE), [EVE, null, null, null]);
  assert.deepEqual(
    historyParams(EVE, { cursor: CURSOR, limit: 7, kind: "erc20_transfer" }),
    [EVE, CURSOR, 7, "erc20_transfer"],
  );
  for (const refused of [
    { cursor: "" },
    { cursor: "9" },
    { cursor: "1&limit=500" },
    { cursor: CURSOR.toUpperCase() },
    { cursor: `${CURSOR}00` },
    { limit: 0 },
    { limit: 101 },
    { limit: 1.5 },
    { kind: "Transfer" },
    { kind: "" },
  ]) {
    assert.throws(() => historyParams(EVE, refused));
  }
  assert.equal(HISTORY_DEFAULT_LIMIT, 50);
  assert.equal(historyAccount(` ${DID.toUpperCase()} `), DID);
  assert.equal(historyAccount(EVE.toUpperCase().replace("0X", "0x")), EVE);
  assert.throws(() => historyAccount(ACCOUNT));
  assert.throws(() => historyAccount("not-an-account"));

  const unifiedPage = decodeUnifiedHistoryPage(recordedUnified);
  assert.deepEqual(
    unifiedPage.items.map((row) => [
      row.id,
      row.side,
      row.blockHeight,
      row.txIndex,
      row.logIndex,
      row.txHash,
    ]),
    [
      [
        "3",
        "paxeer",
        10,
        0,
        0,
        "0x797e9e5578c09ef56843fde44d70bb75668b3f5e7a353e83765492ed9518138d",
      ],
      [
        "6",
        "paxeer",
        11,
        0,
        0,
        "0x5766dcd17f15367e378fa8ad1fac961e315a11e636bc83369712ce41d64c1c23",
      ],
      [
        "9",
        "paxeer",
        12,
        0,
        0,
        "0xf50e88695bb40383a5ca8146cbb9f9b981400cd8ecb47bc748cae8a00203c59d",
      ],
      [
        "11",
        "paxeer",
        12,
        1,
        0,
        "0x7c95a881e0beba2f55c5d2f38648f0db27466dbca57aa196c90505e6ce0d0238",
      ],
    ],
  );
  assert.deepEqual(unifiedPage.accounts, [{ side: "paxeer", account: EVE }]);
  assert.equal(unifiedPage.nextCursor, null);
  assert.equal(unifiedPage.account.evm_address, EVE);
  assert.equal(unifiedPage.items[0]!.direction, "out");
  assert.equal(unifiedPage.items[0]!.amount, 1000000000000000000n);
  assert.equal(unifiedPage.items[0]!.assetMetadata?.decimals, 18);
  assert.equal(unifiedPage.items[0]!.assetMetadata?.symbol, null);
  assert.equal(
    unifiedPage.items[1]!.assetMetadata?.pointer,
    `0x${"cc".repeat(20)}`,
  );
  assert.equal(unifiedPage.items[1]!.assetMetadata?.denom, "ulxp");
  assert.equal(unifiedPage.items[1]!.assetMetadata?.symbol, "LXP");
  assert.equal(unifiedPage.items[3]!.assetMetadata, null);

  function history_boundary_rows_decode(): void {
    const MAX_U256 = (1n << 256n) - 1n;
    const first = {
      id: "explorer:1",
      height_or_seq: "10",
      chain: "paxeer",
      kind: "native_transfer",
      direction: "out",
      account: EVE,
      counterparty: EVM,
      asset: "evm:native",
      amount: MAX_U256.toString(),
      tx_hash: `0x${"12".repeat(32)}`,
      ordinal: "0",
      final: false,
      decoded: { position: "10" },
      asset_metadata: {
        asset: "evm:native",
        chain: "paxeer",
        kind: "native",
        address: null,
        denom: null,
        symbol: null,
        decimals: 18,
        native_id: null,
        pointer: null,
        metadata: {},
      },
      blockHeight: 10,
      txIndex: 0,
      logIndex: 0,
      side: "paxeer",
    };
    const layerx = {
      ...first,
      id: "2",
      height_or_seq: "11",
      chain: "layerx",
      kind: "asset_transfer",
      direction: "in",
      account: ACCOUNT,
      counterparty: UNJOINED,
      asset: NATIVE,
      amount: "7",
      tx_hash: `0x${"34".repeat(32)}`,
      ordinal: "1",
      final: true,
      decoded: { transfer: { amount: "7", recipient: ACCOUNT } },
      asset_metadata: {
        asset: NATIVE,
        chain: "layerx",
        kind: "native",
        address: null,
        denom: "ulxp",
        symbol: "LXP",
        decimals: 6,
        native_id: NATIVE,
        pointer: EVM,
        metadata: {
          display: { name: "LayerX asset", tags: ["native", "LXP"] },
        },
      },
      blockHeight: 11,
      txIndex: 1,
      logIndex: 1,
      side: "layerx",
    };
    const items = [
      first,
      layerx,
      {
        ...first,
        id: "explorer:3",
        height_or_seq: "12",
        amount: "2",
        asset_metadata: null,
        blockHeight: 12,
        txIndex: 2,
        logIndex: 2,
      },
      {
        ...first,
        id: "4",
        height_or_seq: "13",
        amount: "3",
        counterparty: null,
        blockHeight: 13,
        txIndex: 3,
        logIndex: 3,
      },
    ];
    const document = {
      account: identities,
      accounts: [
        { side: "paxeer", account: EVE },
        { side: "layerx", account: ACCOUNT },
      ],
      items,
      next_cursor: "000000000000000d0000000300000003",
    };
    const page = decodeUnifiedHistoryPage(document);
    assert.deepEqual(page.account, identities);
    assert.deepEqual(page.accounts, document.accounts);
    assert.deepEqual(
      page.items.map((row) => row.id),
      ["explorer:1", "2", "explorer:3", "4"],
    );
    assert.deepEqual(
      page.items.map((row) => [row.blockHeight, row.txIndex, row.logIndex]),
      [
        [10, 0, 0],
        [11, 1, 1],
        [12, 2, 2],
        [13, 3, 3],
      ],
    );
    assert.equal(page.items[0]!.amount, MAX_U256);
    assert.deepEqual(page.items[1], {
      id: "2",
      heightOrSeq: 11n,
      chain: "layerx",
      kind: "asset_transfer",
      direction: "in",
      account: ACCOUNT,
      counterparty: UNJOINED,
      asset: NATIVE,
      amount: 7n,
      txHash: `0x${"34".repeat(32)}`,
      ordinal: 1n,
      final: true,
      decoded: { transfer: { amount: "7", recipient: ACCOUNT } },
      assetMetadata: {
        asset: NATIVE,
        chain: "layerx",
        kind: "native",
        address: null,
        denom: "ulxp",
        symbol: "LXP",
        decimals: 6,
        nativeId: NATIVE,
        pointer: EVM,
        metadata: {
          display: { name: "LayerX asset", tags: ["native", "LXP"] },
        },
      },
      blockHeight: 11,
      txIndex: 1,
      logIndex: 1,
      side: "layerx",
    });
    assert.equal(page.items[2]!.assetMetadata, null);
    assert.equal(page.items[3]!.counterparty, null);
    assert.equal(page.nextCursor, document.next_cursor);
    assert.throws(
      () =>
        decodeUnifiedHistoryPage({
          ...document,
          items: [
            { ...first, amount: (1n << 256n).toString() },
            ...items.slice(1),
          ],
        }),
      /^Error: Invalid history decimal$/,
    );
  }
  test(history_boundary_rows_decode);

  const paxeerPage = decodePaxeerHistoryPage(recordedPaxeer);
  assert.equal(paxeerPage.account, EVE);
  assert.equal(paxeerPage.nextCursor, null);
  assert.deepEqual(
    paxeerPage.items.map((row) => [row.id, row.side]),
    [
      ["3", null],
      ["6", null],
      ["9", null],
      ["11", null],
    ],
  );
  assert.equal(
    decodePaxeerHistoryPage({ ...recordedPaxeer, items: [], next_cursor: null })
      .items.length,
    0,
  );
  assert.equal(
    decodePaxeerHistoryPage({ ...recordedPaxeer, next_cursor: CURSOR })
      .nextCursor,
    CURSOR,
  );

  const [native, pointer, , erc20] = recordedRows as [
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
  ];
  for (const refused of [
    () =>
      decodeUnifiedHistoryPage({
        ...recordedUnified,
        items: [...recordedRows].reverse(),
      }),
    () =>
      decodeUnifiedHistoryPage({
        ...recordedUnified,
        items: [native, recordedPaxeer.items[1]],
      }),
    () =>
      decodeUnifiedHistoryPage({
        ...recordedUnified,
        items: [native, { ...pointer, txIndex: "0" }],
      }),
    () => decodePaxeerHistoryPage({ ...recordedPaxeer, account: DID }),
    () => decodePaxeerHistoryPage({ ...recordedPaxeer, next_cursor: "9" }),
    () =>
      decodePaxeerHistoryPage({
        ...recordedPaxeer,
        items: [],
        next_cursor: CURSOR,
      }),
    () =>
      decodeUnifiedHistoryPage({
        ...recordedUnified,
        items: [{ ...native, amount: "-7" }],
      }),
    () =>
      decodeUnifiedHistoryPage({
        ...recordedUnified,
        items: [{ ...native, direction: "sideways" }],
      }),
    () =>
      decodeUnifiedHistoryPage({
        ...recordedUnified,
        items: [
          {
            ...native,
            asset_metadata: { ...(pointer.asset_metadata as object) },
          },
        ],
      }),
    () => decodeUnifiedHistoryPage(recordedUnified, 3),
    () =>
      decodeHistoryAssetMetadata({
        ...(native.asset_metadata as object),
        decimals: 256,
      }),
  ]) {
    assert.throws(refused);
  }
  assert.equal(erc20.side, "paxeer");

  assert.equal("getHistory" in JsonRpcClient.prototype, false);

  const historyRequests: {
    readonly method: unknown;
    readonly params: unknown;
  }[] = [];
  const historyGateway = http.createServer((request, response) => {
    if (request.url !== "/") {
      request.resume();
      response.writeHead(404);
      response.end();
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        id: string;
        method: string;
        params: unknown;
      };
      assert.equal(request.method, "POST");
      assert.equal(request.url, "/");
      assert.equal(request.headers["content-type"], "application/json");
      historyRequests.push({ method: body.method, params: body.params });
      const result =
        body.method === "px_getHistory" ? recordedPaxeer : recordedUnified;
      const encoded = Buffer.from(
        JSON.stringify({ jsonrpc: "2.0", id: body.id, result }),
        "utf8",
      );
      response.writeHead(200, {
        "Content-Type": "application/json",
        "Content-Length": encoded.length,
      });
      response.end(encoded);
    });
  });
  historyGateway.listen(0, "127.0.0.1");
  await once(historyGateway, "listening");
  const historyAddress = historyGateway.address();
  assert(
    historyAddress !== null && typeof historyAddress === "object",
    "history gateway listener missing",
  );
  try {
    for (const suffix of ["/rpc", "/rpc/ws"]) {
      const response: Response = await fetch(`http://127.0.0.1:${historyAddress.port}${suffix}`, { method: "POST", body: "{}" });
      assert.equal(response.status, 404);
    }
    assert.equal(historyRequests.length, 0);
    const px = new PxClient({
      endpoint: `http://127.0.0.1:${historyAddress.port}`,
    });
    const unified = await px.getUnifiedHistory(DID.toUpperCase(), { limit: 4 });
    assert.deepEqual(
      unified.items.map((row) => row.id),
      ["3", "6", "9", "11"],
    );
    const paxeer = await px.getHistory(DID, {
      cursor: CURSOR,
      kind: "erc20_transfer",
    });
    assert.equal(paxeer.items.length, 4);
    await px.getHistory(EVE.toUpperCase().replace("0X", "0x"));
    await assert.rejects(px.getUnifiedHistory(EVE, { limit: 2 }));
    await assert.rejects(px.getHistory(ACCOUNT));
    assert.deepEqual(historyRequests, [
      { method: "px_getUnifiedHistory", params: [DID, null, 4, null] },
      {
        method: "px_getHistory",
        params: [DID, CURSOR, null, "erc20_transfer"],
      },
      { method: "px_getHistory", params: [EVE, null, null, null] },
      { method: "px_getUnifiedHistory", params: [EVE, null, 2, null] },
    ]);
  } finally {
    historyGateway.close();
    await once(historyGateway, "close");
  }
}
await test(px_history_routes);
