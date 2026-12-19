import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/wallet')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Paxport wallet</h1>
        <p className="page-description">Review EVM requests and access a signed-in wallet through Paxport.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Paxport</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @paxeer/wallet@0.2.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 24 or later.</p>
      <pre><code>{"import { JsonRpcClient } from '@paxeer/wallet';\n\nconst rpc = new JsonRpcClient({\n  url: 'https://api1.mainnet-beta.paxeer.network', timeoutMs: 10000,\n});\nconst chain = await rpc.call('eth_chainId');\nif (chain !== '0x7d') throw new Error('Expected Paxeer');\nconsole.log('Chain', Number(chain));"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/wallet</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
