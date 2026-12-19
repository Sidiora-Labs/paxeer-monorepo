import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/ios')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">iOS</h1>
        <p className="page-description">Check payment evidence on iOS before displaying a settled state.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>LayerXMobile 0.1.0 waits for LayerXSDK 0.1.0 for Swift. After both releases add this dependency to Package.swift.</p>
      <pre><code>{".package(url: \"https://github.com/Sidiora-Labs/LayerXMobile.git\", exact: \"0.1.0\")"}</code></pre>
      <h2>Quickstart</h2>
      <pre><code>{"swift run --package-path sdk/integrations/ios/examples/quickstart"}</code></pre>
    </DocsLayout>
  )
}
