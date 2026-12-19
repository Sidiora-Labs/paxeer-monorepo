import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/paxctl')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Node operations CLI</h1>
        <p className="page-description">Inspect available node and workflow management commands.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Command-line tools</p>
      <h2>Install</h2>
      <p>Build the 0.0.70 source archive with Go 1.26. The upstream module path installs a different client.</p>
      <pre><code>{"go build -trimpath -o paxctl .\n./paxctl --version\n./paxctl chain-id https://api-mainnet-beta.paxeer.network"}</code></pre>
    </DocsLayout>
  )
}
