import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/gateway-rust')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Chainflow for Rust</h1>
        <p className="page-description">Configure an asynchronous gateway client and retry policy.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Chainflow data gateway</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>chainflow-data-gateway</code>.</p>
      <pre><code>{"cargo new demo\ncd demo\ncargo add chainflow-data-gateway"}</code></pre>
      <h2>Quickstart</h2>
      <p>With a current stable Rust toolchain, replace <code>src/main.rs</code> with this example and run <code>cargo run</code>.</p>
      <pre><code>{"use chainflow_data_gateway::ChainflowDataGatewayClient;\nfn main() {\n    let _builder = ChainflowDataGatewayClient::builder().max_retries(0);\n    println!(\"{}\", chainflow_data_gateway::VERSION);\n}"}</code></pre>
      <h2>Main calls</h2>
      <p>Set <code>rest_api_key</code> on the server before <code>build()</code>. Use <code>gateway().list_health().send().await</code> to check availability.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/chainflow/rust</code>. See <code>sdk/chainflow/rust/CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
