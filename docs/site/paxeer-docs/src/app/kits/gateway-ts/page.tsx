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
      <p>Publication is planned for the next release of <code>@sidioralabs/chainflow-data-gateway</code>.</p>
      <pre><code>{"npm init -y\nnpm install @sidioralabs/chainflow-data-gateway"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import ChainflowDataGateway from '@sidioralabs/chainflow-data-gateway'\nconst client = new ChainflowDataGateway({ restAPIKey: '', wsMintKey: null, wsToken: null })\nconsole.log(typeof client.gateway.listHealth)"}</code></pre>
      <h2>Main calls</h2>
      <p>The empty key is for offline inspection only. For <code>gateway.listHealth()</code> use a server-side REST credential. Streaming uses separate WebSocket authorization.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/chainflow/typescript</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
