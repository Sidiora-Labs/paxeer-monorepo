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
      <p>Use the following commands after the next release.</p>
      <pre><code>{"python3 -m venv .venv\n. .venv/bin/activate\npython -m pip install layerx-sdk==0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.py and run python check.py.</p>
      <pre><code>{"from layerx_sdk import PxClient\n\nchain_id = PxClient(\"https://api-mainnet-beta.paxeer.network\").get_chain_id()\nif chain_id != 125:\n    raise RuntimeError(\"Unexpected chain\")\nprint(\"Paxeer X\", chain_id)"}</code></pre>
      <h2>Source</h2>
      <p>See <code>services/agent/sdk/python</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
