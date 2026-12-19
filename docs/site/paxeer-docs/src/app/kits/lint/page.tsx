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
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>layerx-program-lint</code>.</p>
      <pre><code>{"cargo install layerx-program-lint"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use stable Rust. Print the ABI before choosing the version for a project.</p>
      <pre><code>{"layerx-program-lint --abi"}</code></pre>
      <h2>Main calls</h2>
      <p>Pass a project directory to check sources. Use <code>--abi-version</code> and <code>--artifact</code> to check a compiled guest.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>programs/sdk/rust/lint</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
