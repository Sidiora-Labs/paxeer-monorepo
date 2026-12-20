import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/lint')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Program linter</h1>
        <p className="page-description">Check a guest project and its compiled artifact against the program ABI.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Command-line tools</p>
      <h2>Source build</h2>
      <p>Build <code>sidioralabs-layerx-program-lint</code> from source, in the monorepo at <code>programs/sdk/rust/lint</code>. Publication depends on the programs runtime and registry.</p>
      <pre><code>{"cargo test --manifest-path programs/sdk/rust/lint/Cargo.toml"}</code></pre>
    </DocsLayout>
  )
}
