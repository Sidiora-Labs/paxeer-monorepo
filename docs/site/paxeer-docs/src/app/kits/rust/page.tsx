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
      <p>Publication of <code>layerx-sdk 0.1.0</code> is on hold until the programs runtime and registry dependencies are published. From the repository root, check the local package with</p>
      <pre><code>{"cargo test --manifest-path services/agent/crates/layerx-sdk/Cargo.toml"}</code></pre>
    </DocsLayout>
  )
}
