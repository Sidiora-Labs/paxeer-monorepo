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
      <p>Publication is planned for the next release of <code>chainflow-data-gateway</code>.</p>
      <pre><code>{"python3 -m venv .venv\n. .venv/bin/activate\npython -m pip install chainflow-data-gateway"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Python 3.11 or later on a Unix shell. Save the example as <code>check.py</code> and run <code>python check.py</code>.</p>
      <pre><code>{"from chainflow_data_gateway import ChainflowDataGateway\nwith ChainflowDataGateway() as client:\n    print(callable(client.gateway.list_health))"}</code></pre>
      <h2>Main calls</h2>
      <p>Expect True. For a real request set the REST credential on the server before calling <code>gateway.list_health()</code>. Use <code>AsyncChainflowDataGateway</code> in an event loop.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/chainflow/python</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
