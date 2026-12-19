import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import {
  PxClient, AGENT_ENVELOPE_OPERATION_NAMES, AGENT_OPERATIONS, RETIRED_OPERATION_NAMES,
  layerx_sdk_ts_package, platform_sdk_typescript,
} from "../src/index.js";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
assert.deepEqual(layerx_sdk_ts_package(), {
  name: manifest.name, version: manifest.version, contractMajor: 2,
});
assert.equal(platform_sdk_typescript().version, manifest.version);
assert.deepEqual([...AGENT_OPERATIONS].sort(), AGENT_ENVELOPE_OPERATION_NAMES);
assert.ok(AGENT_OPERATIONS.every(name => !RETIRED_OPERATION_NAMES.includes(name)));

let result = "0x7d";
const server = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const { id, method, params } = JSON.parse(body);
  assert.equal(method, "eth_chainId");
  assert.deepEqual(params, []);
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
});
server.listen(0, "127.0.0.1");
try {
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const client = new PxClient({ endpoint: `http://127.0.0.1:${address.port}` });
  assert.equal(await client.getChainId(), 125n);
  result = "0x07d";
  await assert.rejects(client.getChainId(), /Invalid chain ID/);
} finally {
  server.close();
}
