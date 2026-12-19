import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/program-rust')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Programs in Rust</h1>
        <p className="page-description">Represent program amounts exactly with checked integer arithmetic.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Programs</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>layerx-program-sdk</code>.</p>
      <pre><code>{"cargo new demo\ncd demo\ncargo add layerx-program-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>With a current stable Rust toolchain, replace <code>src/main.rs</code> with this example and run <code>cargo run</code>.</p>
      <pre><code>{"use layerx_program_sdk::Amount;\nfn main() {\n    let units = Amount::from_u128(125);\n    assert_eq!(units.value(), 125);\n}"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>from_be_bytes</code> and <code>to_be_bytes</code> at the ABI boundary. See <Link href="/program-workspace">Program workspace</Link> to build a guest.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>programs/sdk/rust</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
