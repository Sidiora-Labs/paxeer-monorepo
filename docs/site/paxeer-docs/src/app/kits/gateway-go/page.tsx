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
      <h2>Local install</h2>
      <p>Version 0.1.0 has no fetchable module path. In a checkout, use the local replacement and run the public health check.</p>
      <pre><code>{"cd sdk/chainflow/go\ngo run ./examples/quickstart"}</code></pre>
    </DocsLayout>
  )
}
