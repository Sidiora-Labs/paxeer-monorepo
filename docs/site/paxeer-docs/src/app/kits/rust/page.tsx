import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/rust')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for Rust</h1>
        <p className="page-description">Select a registration tenant and prepare a node connection.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Source build</h2>
      <p>Build <code>sidioralabs-layerx-sdk</code> from source, in the monorepo at <code>services/agent/crates/layerx-sdk</code>. Publication depends on the programs runtime and registry.</p>
      <pre><code>{"cargo test --manifest-path services/agent/crates/layerx-sdk/Cargo.toml"}</code></pre>
    </DocsLayout>
  )
}
