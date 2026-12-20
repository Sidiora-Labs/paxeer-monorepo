import { PxClient } from "@sidioralabs/layerx-sdk";
import { evidenceRung } from "@sidioralabs/layerx-buyer-middleware";

const client = new PxClient({ endpoint: "https://api-mainnet-beta.paxeer.network" });
const chainId = await client.getChainId();
if (chainId !== 125n) throw new Error("Unexpected chain");
console.log("Paxeer X", String(chainId));
console.log(evidenceRung("receipt-verified"));
