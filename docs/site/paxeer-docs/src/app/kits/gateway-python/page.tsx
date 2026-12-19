import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/gateway-python')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Chainflow for Python</h1>
        <p className="page-description">Prepare a synchronous or asynchronous market data client.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Chainflow data gateway</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"python3 -m venv .venv\n. .venv/bin/activate\npython -m pip install chainflow-data-gateway==0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.py and run python check.py.</p>
      <pre><code>{"from chainflow_data_gateway import ChainflowDataGateway\n\nwith ChainflowDataGateway() as client:\n    print(client.gateway.list_health().strip())"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/chainflow/python</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
