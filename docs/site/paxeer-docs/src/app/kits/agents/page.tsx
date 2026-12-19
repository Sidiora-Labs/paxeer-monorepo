import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/agents')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Agent integrations</h1>
        <p className="page-description">Connect agent tools to an authenticated transport.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@sidiora/layerx-agent-integrations</code>.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-agent-integrations"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { DECLARED_KEYS } from '@sidiora/layerx-agent-integrations'\nconsole.log(DECLARED_KEYS)"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>readDeclaredConfig</code> to validate configuration and <code>authenticatedAgentTransport</code> to attach authorization.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/integrations/agents</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
