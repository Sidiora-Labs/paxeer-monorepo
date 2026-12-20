import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/layerxctl')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Node client CLI</h1>
        <p className="page-description">Read pending EVM state or inspect a specific block.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Command-line tools</p>
      <h2>Source build</h2>
      <p>Build <code>sidioralabs-layerxctl</code> from source, in the monorepo at <code>cmd/layerxctl</code>. Publication depends on the programs runtime and registry.</p>
      <pre><code>{"cargo test --manifest-path cmd/layerxctl/Cargo.toml"}</code></pre>
    </DocsLayout>
  )
}
