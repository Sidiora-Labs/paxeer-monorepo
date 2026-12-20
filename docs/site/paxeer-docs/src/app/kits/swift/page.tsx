import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/swift')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for Swift</h1>
        <p className="page-description">Read the chain registry with LayerXSDK 0.1.0 from source.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Install</h2>
      <p>Extract <code>LayerXSDK-0.1.0.tar.gz</code> beside your Swift 5.9 executable package. Add the first line to the package dependencies and the second to your executable target dependencies in <code>Package.swift</code>. Remote installation awaits a standalone package root or registry release.</p>
      <pre><code>{".package(path: \"../LayerXSDK\")\n.product(name: \"LayerXSDK\", package: \"LayerXSDK\")"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use <a href="https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/sdk/platform/swift/examples/quickstart/main.swift">main.swift</a> from the archive as your executable entry point. Run the package to print the registered chain count in hexadecimal without a wallet.</p>
      <pre><code>{"swift run"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>PlatformClient</code> with <code>HumanHTTPTransport</code>. Call <code>humanMoveQuote</code> before <code>humanMoveCommit</code>.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/platform/swift</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
