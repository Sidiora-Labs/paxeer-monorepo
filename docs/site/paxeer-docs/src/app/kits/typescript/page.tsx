import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/typescript')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for TypeScript</h1>
        <p className="page-description">Prepare an idempotent operation for the Human API.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-sdk@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 22 or later.</p>
      <pre><code>{"import { PxClient } from \"@sidiora/layerx-sdk\";\n\nconst client = new PxClient({ endpoint: \"https://api-mainnet-beta.paxeer.network\" });\nconst chainId = await client.getChainId();\nif (chainId !== 125n) throw new Error(\"Unexpected chain\");\nconsole.log(\"Paxeer X\", String(chainId));"}</code></pre>
      <h2>Source</h2>
      <p>See <code>services/agent/sdk/typescript</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
