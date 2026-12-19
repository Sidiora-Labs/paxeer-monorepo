import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/merchant')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Merchant middleware</h1>
        <p className="page-description">Handle merchant checkout sessions and settlement webhooks.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@sidiora/layerx-merchant-middleware</code>.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-merchant-middleware"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { platform_mw_merchant } from '@sidiora/layerx-merchant-middleware'\nconsole.log(platform_mw_merchant())"}</code></pre>
      <h2>Main calls</h2>
      <p><code>platform_mw_merchant()</code> identifies the installed adapter. Use <code>MerchantMiddleware</code> to connect your application transport.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>services/platform/middleware/merchant</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
