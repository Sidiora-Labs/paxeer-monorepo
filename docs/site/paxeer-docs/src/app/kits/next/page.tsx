import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/next')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Next.js</h1>
        <p className="page-description">Expose payment and webhook routes from a server application.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@sidiora/layerx-next</code>.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-next"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { WEBHOOK_TIMESTAMP_HEADER } from '@sidiora/layerx-next'\nconsole.log(WEBHOOK_TIMESTAMP_HEADER)"}</code></pre>
      <h2>Main calls</h2>
      <p>Export handlers from <code>createLayerXResourceRoute</code> and <code>createLayerXWebhookRoute</code>. Keep credentials on the server.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/integrations/next</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
