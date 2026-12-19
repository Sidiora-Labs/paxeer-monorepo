import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Market SDK</h1>
        <p className="page-description">Check raw amounts before formatting them for display.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@kindle/sdk</code>. The current workspace manifest is private.</p>
      <pre><code>{"npm init -y\nnpm install @kindle/sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { usdl6 } from '@kindle/sdk'\nconsole.log(usdl6('1000000'))"}</code></pre>
      <h2>Main calls</h2>
      <p><code>usdl6</code> validates raw USDL units. <code>pax18</code> tags PAX units. Use <code>displayAmount</code> to format them.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/sdk</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
