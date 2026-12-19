import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/metadata-sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Token metadata</h1>
        <p className="page-description">Check response size limits before uploading token metadata.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>metadata-sdk</code>. The current workspace manifest is private.</p>
      <pre><code>{"npm init -y\nnpm install metadata-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { METADATA_RESPONSE_LIMITS } from 'metadata-sdk'\nconsole.log(METADATA_RESPONSE_LIMITS)"}</code></pre>
      <h2>Main calls</h2>
      <p>Create a client with <code>createMetadataClient</code>. Use <code>uploadMetadata</code> only after validating media and authorizing the upload.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/metadata-sdk</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
