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
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-merchant-middleware@0.1.0 @sidiora/layerx-sdk@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 22 or later.</p>
      <pre><code>{"import { PxClient } from \"@sidiora/layerx-sdk\";\nimport { platform_mw_merchant } from \"@sidiora/layerx-merchant-middleware\";\n\nconst client = new PxClient({ endpoint: \"https://api-mainnet-beta.paxeer.network\" });\nconst chainId = await client.getChainId();\nif (chainId !== 125n) throw new Error(\"Unexpected chain\");\nconsole.log(\"Paxeer X\", String(chainId));\nconsole.log(platform_mw_merchant());"}</code></pre>
      <h2>Source</h2>
      <p>See <code>services/platform/middleware/merchant</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
