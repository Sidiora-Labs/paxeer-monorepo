import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/gateway-ts')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Chainflow for TypeScript</h1>
        <p className="page-description">Inspect gateway resources for market data and price feeds.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Chainflow data gateway</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @sidioralabs/chainflow-data-gateway@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 22 or later.</p>
      <pre><code>{"import ChainflowDataGateway from '@sidioralabs/chainflow-data-gateway';\n\nconst client = new ChainflowDataGateway();\nconsole.log((await client.gateway.listHealth()).trim());"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/chainflow/typescript</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
