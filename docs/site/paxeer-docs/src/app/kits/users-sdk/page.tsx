import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/users-sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Public profiles</h1>
        <p className="page-description">Look up public wallet profiles and manage watchlists in incipio.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>users-sdk</code>. The current workspace manifest is private.</p>
      <pre><code>{"npm init -y\nnpm install users-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { UsersHttpClient } from 'users-sdk'\nconsole.log(typeof UsersHttpClient.prototype.getProfile)"}</code></pre>
      <h2>Main calls</h2>
      <p>Configure the users API base URL with <code>configure</code>. Pass a wallet address to <code>getProfile</code> or <code>getWatchlist</code>.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/users-sdk</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
