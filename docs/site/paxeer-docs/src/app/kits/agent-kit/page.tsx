import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/agent-kit')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Agent kit</h1>
        <p className="page-description">List the available incipio tools before granting an agent access.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>The next release will include <code>@kindle/agent-kit</code>. The current workspace manifest is private.</p>
      <pre><code>{"npm init -y\nnpm install @kindle/agent-kit"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Node.js 22 in an empty directory. Save this as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { TOOL_NAMES } from '@kindle/agent-kit'\nconsole.log(TOOL_NAMES)"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>TOOL_SCHEMAS</code> to inspect inputs and <code>invokeTool</code> with a configured <code>LaunchpadAgentKit</code> to dispatch an approved operation.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/agent-kit</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
