import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/stats-sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Pool statistics</h1>
        <p className="page-description">Read one or several pool summaries through the statistics service.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>The next release will include <code>stats-sdk</code>. The current workspace manifest is private.</p>
      <pre><code>{"npm init -y\nnpm install stats-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Node.js 22 in an empty directory. Save this as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { StatsHttpClient } from 'stats-sdk'\nconsole.log(typeof StatsHttpClient.prototype.getPoolStatsBatch)"}</code></pre>
      <h2>Main calls</h2>
      <p>Set the service URL with <code>configure</code>. Use <code>getPoolStats</code> for one address or <code>getPoolStatsBatch</code> for several.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/stats-sdk</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
