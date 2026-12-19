import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/swift')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for Swift</h1>
        <p className="page-description">Quote payments and verify execution receipts from Swift.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>LayerXSDK</code>. Use Git and Swift 5.9 or newer on macOS for this source install.</p>
      <pre><code>{"git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git\ncd paxeer-monorepo\nswift build --package-path sdk/platform/swift"}</code></pre>
      <h2>Quickstart</h2>
      <p>Stay in the repository root to exercise the library through its tests. In a Swift package, use a local path dependency pointing to the source directory.</p>
      <pre><code>{"swift test --package-path sdk/platform/swift"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>PlatformClient</code> with <code>HumanHTTPTransport</code>. Call <code>humanMoveQuote</code> before <code>humanMoveCommit</code>.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/platform/swift</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
