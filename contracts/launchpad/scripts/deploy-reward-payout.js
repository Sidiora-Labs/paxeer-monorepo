// Compile first. Run with node scripts/deploy-reward-payout.js TOKEN OWNER PAYOUT_KEY ITEM PERIOD DAILY
// Caps are raw six-decimal units. Only --deploy uses RPC_URL, CHAIN_ID and PRIVATE_KEY.
const { ethers } = require("ethers");
const artifact = require("../artifacts/contracts/protocol/RewardPayout.sol/RewardPayout.json");

async function main(argv) {
  const local = argv.length === 8 && argv[7] === "--local-test-chain";
  const deploy = (argv.length === 7 || local) && argv[6] === "--deploy";
  if (argv.length !== 6 && !deploy) throw new Error("Invalid arguments");
  const expectedChainId = local ? 31337 : 125;
  const addresses = argv.slice(0, 3).map(ethers.getAddress);
  if (addresses.includes(ethers.ZeroAddress) || new Set(addresses).size !== 3) {
    throw new Error("Invalid addresses");
  }
  const caps = argv.slice(3, 6);
  if (!caps.every((cap) => /^(0|[1-9][0-9]*)$/.test(cap))) throw new Error("Invalid caps");
  const args = [...addresses, ...caps];
  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode);
  const tx = await factory.getDeployTransaction(...args);
  console.log(
    JSON.stringify(
      {
        mode: deploy ? "deploy" : "dry-run",
        expectedChainId,
        constructorArguments: args,
        bytecodeHash: ethers.keccak256(artifact.bytecode),
        initCodeHash: ethers.keccak256(tx.data),
        transactions: [{ to: null, value: "0", data: tx.data }],
      },
      null,
      2
    )
  );
  if (!deploy) return;

  const { RPC_URL, CHAIN_ID, PRIVATE_KEY } = process.env;
  if (!RPC_URL || !CHAIN_ID || !PRIVATE_KEY) throw new Error("Missing deployment environment");
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  try {
    const network = await provider.getNetwork();
    if (network.chainId !== BigInt(expectedChainId) || network.chainId !== BigInt(CHAIN_ID)) {
      throw new Error("Unexpected chain");
    }
    const signer = new ethers.Wallet(PRIVATE_KEY, provider);
    const sent = await signer.sendTransaction({ ...tx, chainId: network.chainId });
    console.log("Deployment transaction", sent.hash);
    const receipt = await sent.wait();
    console.log("RewardPayout", receipt.contractAddress);
  } finally {
    provider.destroy();
  }
}

main(process.argv.slice(2)).catch(() => {
  // RPC and wallet errors can contain credentials. Never log their payloads.
  console.error(
    "Check TOKEN OWNER PAYOUT_KEY ITEM PERIOD DAILY [--deploy [--local-test-chain]] and deployment environment."
  );
  process.exitCode = 1;
});
