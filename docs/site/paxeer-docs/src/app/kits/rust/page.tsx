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
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>layerx-sdk</code>.</p>
      <pre><code>{"cargo new demo\ncd demo\ncargo add layerx-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>With a current stable Rust toolchain, replace <code>src/main.rs</code> with this example and run <code>cargo run</code>.</p>
      <pre><code>{"use layerx_sdk::register::TENANT;\nfn main() { println!(\"{}\", TENANT); }"}</code></pre>
      <h2>Main calls</h2>
      <p><code>register::binding</code> prepares a registration digest. Use <code>RpcClient::connect_node</code> to connect and <code>get_balance</code> to read an account.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>services/agent/crates/layerx-sdk</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
