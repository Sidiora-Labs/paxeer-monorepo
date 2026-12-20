import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/gateway-go')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Chainflow for Go</h1>
        <p className="page-description">Access market, explorer and price feed services from Go.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Chainflow data gateway</p>
      <h2>Install</h2>
      <p>From a Go module, run</p>
      <pre><code>{"go get github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go@v0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Run the health check from the repository root.</p>
      <pre><code>{"cd sdk/chainflow/go\ngo run ./examples/quickstart"}</code></pre>
    </DocsLayout>
  )
}
