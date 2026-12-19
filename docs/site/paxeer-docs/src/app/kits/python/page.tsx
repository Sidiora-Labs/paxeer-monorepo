import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/python')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for Python</h1>
        <p className="page-description">Prepare Python payment requests and read execution evidence.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>layerx-sdk</code>.</p>
      <pre><code>{"python3 -m venv .venv\n. .venv/bin/activate\npython -m pip install layerx-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Python 3.11 or later on a Unix shell. Save the example as <code>check.py</code> and run <code>python check.py</code>.</p>
      <pre><code>{"from layerx_sdk import IdempotencyKey\nkey = IdempotencyKey(\"checkout-125\")\nprint(type(key).__name__)"}</code></pre>
      <h2>Main calls</h2>
      <p>Pass the key to <code>ProductionClient.human</code> for a single logical operation. Use <code>PaymentRpc</code> for node requests.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>services/agent/sdk/python</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
