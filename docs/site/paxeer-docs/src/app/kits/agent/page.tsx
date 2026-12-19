import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/agent')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Agent middleware</h1>
        <p className="page-description">Apply budgets and receipt checks to agent spending.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>The next release will include <code>@sidiora/layerx-agent-middleware</code>. </p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-agent-middleware"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Node.js 22 in an empty directory. Save this as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { platform_mw_agent } from '@sidiora/layerx-agent-middleware'\nconsole.log(platform_mw_agent())"}</code></pre>
      <h2>Main calls</h2>
      <p><code>platform_mw_agent()</code> identifies the installed adapter. Use <code>AgentMiddleware</code> to connect your application transport.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>services/platform/middleware/agent</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
