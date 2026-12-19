import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/ranking-algo-sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Rankings</h1>
        <p className="page-description">Discover supported ranking categories for market lists.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>ranking-algo-sdk</code>. The current workspace manifest is private.</p>
      <pre><code>{"npm init -y\nnpm install ranking-algo-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { rankingCategories } from 'ranking-algo-sdk'\nconsole.log(rankingCategories)"}</code></pre>
      <h2>Main calls</h2>
      <p>Call <code>configure</code> with the service URL before <code>getRankings</code>. Check the watermark for freshness.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/ranking-algo-sdk</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
