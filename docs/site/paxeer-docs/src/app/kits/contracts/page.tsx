import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/contracts')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Chain contracts</h1>
        <p className="page-description">Inspect Solidity interfaces and compile chain contracts locally.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Chain and contracts</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install pax-chain@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 22 or later.</p>
      <pre><code>{"import { chainId, precompiles } from 'pax-chain'\nconst response = await fetch('https://api-mainnet-beta.paxeer.network', {\n  method: 'POST', headers: { 'Content-Type': 'application/json' },\n  body: JSON.stringify({ jsonrpc: '2.0', method: 'eth_chainId', params: [], id: 1 }),\n  signal: AbortSignal.timeout(15000)\n})\nconst { result } = await response.json()\nif (!response.ok || result !== '0x7d') throw new Error('Expected Paxeer chain 125')\nconsole.log(chainId, precompiles.bank.address, precompiles.bank.abi.length)"}</code></pre>
      <h2>Source</h2>
      <p>See <code>contracts</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
