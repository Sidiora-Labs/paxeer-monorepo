import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/indexer-sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Trade indexer</h1>
        <p className="page-description">Read recent trades for a pool through the indexer.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>indexer-sdk</code>. The current workspace manifest is private.</p>
      <pre><code>{"npm init -y\nnpm install indexer-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { HttpClient } from 'indexer-sdk'\nconsole.log(typeof HttpClient.prototype.recentTrades)"}</code></pre>
      <h2>Main calls</h2>
      <p>Call <code>configure</code> on the client with the indexer base URL. Pass the pool address to <code>recentTrades</code>.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/indexer-sdk</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
