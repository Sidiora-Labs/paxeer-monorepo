import { PxClient } from "@sidioralabs/layerx-sdk";
import { paymentCommitment } from "@sidioralabs/layerx-seller-middleware";

const client = new PxClient({ endpoint: "https://api-mainnet-beta.paxeer.network" });
const chainId = await client.getChainId();
if (chainId !== 125n) throw new Error("Unexpected chain");
console.log("Paxeer X", String(chainId));
console.log(paymentCommitment({ layerx: { commitment: "committed" } }));
