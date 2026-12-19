import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/connect')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Connect to the network</h1>
        <p className="page-description">Check the Paxeer X mainnet-beta chain ID, choose a public node and confirm a balance before using a wallet.</p>
      </div>
      <h2>Mainnet-beta</h2>
      <p>Paxeer X runs v7.2.0. Use EVM chain ID <strong>125</strong> (<code>0x7d</code>) and native currency PAX. The consensus chain ID is <code>hyperpax_125-1</code>.</p>
      <p>Use the root path for both transports. Copy these aliases from <code>docs/readme/PUBLIC-RPC.md</code>, which also lists individual nodes for failover.</p>
      <ul>
        <li>HTTPS <code>https://api-mainnet-beta.paxeer.network</code></li>
        <li>WebSocket <code>wss://api-mainnet-beta.paxeer.network</code></li>
        <li>Explorer <a href="https://paxscan.io">Paxscan</a> (see <code>apps/wallet/config/env/schema.ts</code>)</li>
      </ul>
      <h2>Check the connection</h2>
      <p>Run this read-only request from a shell with curl. No wallet is required.</p>
      <pre><code>{"export PAXEER_RPC_URL=https://api-mainnet-beta.paxeer.network\nexport PAXEER_WS_URL=wss://api-mainnet-beta.paxeer.network\ncurl -fsS \"$PAXEER_RPC_URL\" -H 'Content-Type: application/json' -d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_chainId\",\"params\":[]}'"}</code></pre>
      <p>Expect <code>0x7d</code> in the result. Stop if the value differs. See <Link href="/public-rpc">Public RPC endpoints</Link> for subscriptions and error handling.</p>
      <h2>Get a test balance</h2>
      <p>For local experiments, use the <Link href="/emulator">emulator</Link>. Mainnet-beta has no documented public faucet. Request an approved allocation through the operator and check the committed balance in Paxport. The hosted test faucet requires a configured backend and an authorized session. See <code>docs/paxeer-network.md</code> and <Link href="/developer-funding">developer funding</Link>.</p>
    </DocsLayout>
  )
}
