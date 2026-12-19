import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/fastapi')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">FastAPI</h1>
        <p className="page-description">Protect Python routes and validate webhook configuration.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>layerx-fastapi</code>.</p>
      <pre><code>{"python3 -m venv .venv\n. .venv/bin/activate\npython -m pip install layerx-fastapi"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Python 3.11 or later on a Unix shell. Save the example as <code>check.py</code> and run <code>python check.py</code>.</p>
      <pre><code>{"from layerx_fastapi import DECLARED_KEYS\nprint(DECLARED_KEYS)"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>read_declared_config</code> to parse environment settings and <code>assert_no_published_secrets</code> to reject exposed credentials.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/integrations/fastapi</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
