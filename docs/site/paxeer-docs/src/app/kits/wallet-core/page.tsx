import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/wallet-core')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Wallet core</h1>
        <p className="page-description">Share contacts and approval models between wallet clients.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Paxport</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@paxeer/wallet-core</code>. Import a named subpath because the root module exports no values.</p>
      <pre><code>{"npm init -y\nnpm install @paxeer/wallet-core"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { createContacts } from '@paxeer/wallet-core/contacts'\nconsole.log(typeof createContacts)"}</code></pre>
      <h2>Main calls</h2>
      <p>Pass a contacts store to <code>createContacts</code>. Use <code>hasContactChanges</code> to compare edited values before saving.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/wallet-core</code>. See <code>sdk/wallet-core/CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
