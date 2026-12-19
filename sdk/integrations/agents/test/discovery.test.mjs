import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

for (const example of ["agent-runtime", "mcp-server"]) {
  test(`${example} answers discovery without providers`, () => {
    const file = fileURLToPath(new URL(`../examples/${example}/index.mjs`, import.meta.url));
    const result = spawnSync(process.execPath, [file, "--list-tools"], {
      input: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }) + "\n",
      encoding: "utf8",
      env: {},
      timeout: 30000,
    });
    assert.equal(result.status, 0, result.stderr);
    const reply = JSON.parse(result.stdout);
    assert.equal(reply.id, 7);
    assert.deepEqual(reply.result.tools.map(tool => tool.name),
      ["layerx_spend", "layerx_track", "layerx_verify_receipt", "layerx_events"]);
  });
}
