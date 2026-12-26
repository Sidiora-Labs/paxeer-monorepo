import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/verify-a-contract')

export default function VerifyAContract() {
  return <DocsLayout>
    <div className="page-header">
      <h1 className="page-title">Verify a contract</h1>
      <p className="page-description">Publish Solidity or Vyper source for a contract on Paxscan and get a verified contract page through the web form or an automation API.</p>
    </div>
    <p>Use the contract address on chain 125 and preserve the exact compiler version, optimizer settings, EVM version, constructor arguments, and linked library addresses used for deployment. Verification compiles the submitted source and compares its deployed bytecode with the chain.</p>
    <h2>Web page</h2>
    <p>Open the contract address in Paxscan, choose <strong>Verify &amp; Publish</strong>, select the matching method, upload the source files or standard JSON input, and submit. The result page reports a verified contract or the compiler and bytecode reason for rejection. Sourcify needs the metadata JSON and the source files that match the deployed metadata.</p>
    <h2>Forge</h2>
    <pre><code className="language-bash">{`forge verify-contract \\
  --chain-id 125 \\
  --verifier blockscout \\
  --verifier-url https://paxscan.paxeer.app/api/ \\
  --watch \\
  "$CONTRACT_ADDRESS" src/Contract.sol:Contract`}</code></pre>
    <p>Set <code>CONTRACT_ADDRESS</code> to the deployed address. Add <code>--constructor-args $(cast abi-encode &apos;constructor(uint256)&apos; 42)</code> for explicit constructor arguments. Use <code>--watch</code> to poll the returned GUID and stop with the verifier&apos;s reason.</p>
    <h2>Hardhat</h2>
    <pre><code className="language-javascript">{`require("@nomicfoundation/hardhat-verify");

module.exports = {
  solidity: "0.8.27",
  networks: { paxeer: { url: process.env.PAXEER_RPC_URL, chainId: 125 } },
  etherscan: {
    apiKey: { paxeer: "unused" },
    customChains: [{
      network: "paxeer", chainId: 125,
      urls: { apiURL: "https://paxscan.paxeer.app/api", browserURL: "https://paxscan.paxeer.app" }
    }]
  }
};`}</code></pre>
    <pre><code className="language-bash">{`npx hardhat verify --network paxeer "$CONTRACT_ADDRESS" 42`}</code></pre>
    <p>This example uses Hardhat 2 and the verification plugin 2.x. Use the compiler settings from your project and replace <code>42</code> with your constructor arguments. Omit it for a constructor without arguments. Keep the API URL at the explorer root with the <code>/api</code> path.</p>
    <h2>API v2</h2>
    <p>Submit source with <code>POST /api/v2/smart-contracts/&lt;address&gt;/verification/via/...</code>. The available methods are <code>flattened-code</code>, <code>standard-input</code>, <code>multi-part</code>, <code>vyper-code</code>, <code>vyper-multi-part</code>, <code>vyper-standard-input</code>, and <code>sourcify</code>. The standard input and multi-part methods carry the compiler version and metadata needed for imported files and libraries.</p>
    <pre><code className="language-bash">{`curl -X POST \\
  "https://paxscan.paxeer.app/api/v2/smart-contracts/$CONTRACT_ADDRESS/verification/via/standard-input" \\
  -F "compiler_version=v0.8.27+commit.40a35a09" \\
  -F "files[0]=@input.json;type=application/json"

curl -X POST \\
  "https://paxscan.paxeer.app/api/v2/smart-contracts/$CONTRACT_ADDRESS/verification/via/multi-part" \\
  -F "compiler_version=v0.8.27+commit.40a35a09" \\
  -F "files[0]=@src/Contract.sol;filename=src/Contract.sol" \\
  -F "files[1]=@src/Library.sol;filename=src/Library.sol"`}</code></pre>
    <p>Keep source paths identical to the deployment. For linked libraries, include their source files and add <code>-F &apos;libraries=&#123;"Library":"0x..."&#125;&apos;</code> with the deployed address. If two files declare the same name, use <code>src/Library.sol:Library</code> as the key.</p>
    <h2>Etherscan-compatible API</h2>
    <pre><code className="language-bash">{`curl -X POST https://paxscan.paxeer.app/api \\
  --data-urlencode module=contract --data-urlencode action=verifysourcecode \\
  --data-urlencode "contractaddress=$CONTRACT_ADDRESS" \\
  --data-urlencode codeformat=solidity-standard-json-input \\
  --data-urlencode compilerversion=v0.8.27+commit.40a35a09 \\
  --data-urlencode contractname=Contract.sol:Contract \\
  --data-urlencode sourceCode@input.json

curl "https://paxscan.paxeer.app/api?module=contract&action=checkverifystatus&guid=$GUID"
curl "https://paxscan.paxeer.app/api?module=contract&action=getabi&address=$CONTRACT_ADDRESS"
curl "https://paxscan.paxeer.app/api?module=contract&action=getsourcecode&address=$CONTRACT_ADDRESS"`}</code></pre>
    <p>If the explorer cannot locate the bytecode after retrying, wait for indexing and submit again. When the submission succeeds, set <code>GUID</code> to the returned result and poll <code>checkverifystatus</code>. <code>Pass - Verified</code> ends the workflow. A failure returns the compiler, source, constructor, linked-library, or unavailable-service reason.</p>
    <h2>Health</h2>
    <p>Read <code>GET /api/v2/smart-contracts/verification/health</code> for the configured provider and its current status. The endpoint is cached for ten seconds, so repeated reads do not probe the verifier on every request. It does not expose the verifier address.</p>
    <h2>Diagnose a failure</h2>
    <table><thead><tr><th>Answer</th><th>Next check</th></tr></thead><tbody>
      <tr><td>Pending in queue</td><td>Keep the GUID and poll again while the job is queued or running.</td></tr>
      <tr><td>Fail - Unable to verify</td><td>Read the returned reason for compiler version, source mismatch, constructor arguments, or linked libraries.</td></tr>
      <tr><td>Unknown UID</td><td>The GUID is malformed, unknown to this explorer, or mistyped.</td></tr>
      <tr><td>Verifier unavailable</td><td>Retry after the verifier health reading is healthy. A disabled or empty compiler catalogue is an operator fault.</td></tr>
    </tbody></table>
    <div className="source-note"><strong>Chain:</strong> Paxeer EVM chain ID <code>125</code>. Use the exact deployment settings and never include private keys in a source submission.</div>
  </DocsLayout>
}
