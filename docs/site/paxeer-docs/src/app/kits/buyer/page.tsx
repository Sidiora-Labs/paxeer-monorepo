import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/buyer')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Buyer middleware</h1>
        <p className="page-description">Evaluate payment offers and check receipt evidence.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@sidiora/layerx-buyer-middleware</code>.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-buyer-middleware"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { platform_mw_buyer } from '@sidiora/layerx-buyer-middleware'\nconsole.log(platform_mw_buyer())"}</code></pre>
      <h2>Main calls</h2>
      <p><code>platform_mw_buyer()</code> identifies the installed adapter. Use <code>BuyerMiddleware</code> to connect your application transport.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>services/platform/middleware/buyer</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
