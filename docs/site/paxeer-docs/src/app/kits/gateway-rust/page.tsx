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
      <p>Use the following commands after the next release.</p>
      <pre><code>{"cargo new demo\ncd demo\ncargo add chainflow-data-gateway@=0.1.0\ncargo add tokio --features macros,rt-multi-thread"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as src/main.rs and run cargo run.</p>
      <pre><code>{"use chainflow_data_gateway::ChainflowDataGatewayClient;\n\n#[tokio::main]\nasync fn main() -> Result<(), Box<dyn std::error::Error>> {\n    let client = ChainflowDataGatewayClient::builder().build()?;\n    let response = client.gateway().list_health().send().await?;\n    println!(\"{}\", std::str::from_utf8(&response)?.trim());\n    Ok(())\n}"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/chainflow/rust</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
