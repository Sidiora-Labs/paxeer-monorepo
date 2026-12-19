import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/names-cli')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Names CLI</h1>
        <p className="page-description">Check that a published site matches its registry entry.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Command-line tools</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@paxeer/names-cli</code>.</p>
      <pre><code>{"npm install --global @paxeer/names-cli"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Node.js 24 or later. Set NAME to an existing registered name, BUCKET_URL to its public content origin and RESOLVER to its deployed resolver address. Set PAXEER_RPC_URL from <Link href="/connect">Connect to the network</Link>.</p>
      <pre><code>{"paxnames verify --name \"$NAME\" --bucket-url \"$BUCKET_URL\" --rpc \"$PAXEER_RPC_URL\" --resolver \"$RESOLVER\""}</code></pre>
      <h2>Main calls</h2>
      <p><code>verify</code> checks the existing site. <code>publish</code> requires signing authority and write access.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>tools/names</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
