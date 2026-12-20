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
      <h2>Source build</h2>
      <p>Build <code>LayerXMobile</code> from source, in the monorepo at <code>sdk/integrations/ios</code>. The library is not in a registry and depends on LayerXSDK.</p>
      <h2>Quickstart</h2>
      <pre><code>{"swift run --package-path sdk/integrations/ios/examples/quickstart"}</code></pre>
    </DocsLayout>
  )
}
