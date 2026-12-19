import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/typescript')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for TypeScript</h1>
        <p className="page-description">Prepare an idempotent operation for the Human API.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Install</h2>
      <p>The next release will include <code>@sidiora/layerx-sdk</code>. </p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Node.js 22 in an empty directory. Save this as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { idempotencyKey } from '@sidiora/layerx-sdk'\nconsole.log(idempotencyKey('checkout-125'))"}</code></pre>
      <h2>Main calls</h2>
      <p>Use a unique key per operation and reuse it on retries. <code>ProductionClient.human</code> sends requests through a configured transport. <code>JsonRpcClient</code> handles node methods.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>services/agent/sdk/typescript</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
