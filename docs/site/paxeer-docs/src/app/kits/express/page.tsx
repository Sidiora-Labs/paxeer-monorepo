import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/express')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Express</h1>
        <p className="page-description">Protect Express resources with payment and webhook middleware.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@sidiora/layerx-express</code>.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-express"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { WEBHOOK_ID_HEADER } from '@sidiora/layerx-express'\nconsole.log(WEBHOOK_ID_HEADER)"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>createLayerXMount</code> to prepare handlers and <code>mountLayerX</code> to register them with the router.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/integrations/express</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
