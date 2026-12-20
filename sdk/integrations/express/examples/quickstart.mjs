import express from "express";
import { once } from "node:events";
import { assertNoPublishedSecrets, offerPurposeHash } from "@sidioralabs/layerx-express";

assertNoPublishedSecrets(process.env);
const rpc = "https://api-mainnet-beta.paxeer.network";
const response = await fetch(rpc, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
  signal: AbortSignal.timeout(10000),
});
if (!response.ok || (await response.json()).result !== "0x7d") throw Error("Check Paxeer RPC");
const app = express();
app.get("/network", (_, res) => res.json({ network: "eip155:125", purpose: offerPurposeHash(rpc) }));
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  console.log(await (await fetch(`http://127.0.0.1:${server.address().port}/network`)).json());
} finally {
  server.close();
}
