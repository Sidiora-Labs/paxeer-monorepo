import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/wallet-core')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Wallet core</h1>
        <p className="page-description">Share contacts and approval models between wallet clients.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Paxport</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @paxeer/wallet-core@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 24 or later.</p>
      <pre><code>{"import { validateTokenAmount } from '@paxeer/wallet-core/payment';\n\nconst response = await fetch('https://api1.mainnet-beta.paxeer.network', {\n  method: 'POST', headers: { 'Content-Type': 'application/json' },\n  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),\n  signal: AbortSignal.timeout(10000),\n});\nif (!response.ok || (await response.json()).result !== '0x7d') throw new Error('Expected Paxeer');\nconsole.log('Chain 125, atomic units:', validateTokenAmount('1.25', 18).toString());"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/wallet-core</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
