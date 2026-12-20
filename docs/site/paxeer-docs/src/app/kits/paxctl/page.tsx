import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/paxctl')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Node operations CLI</h1>
        <p className="page-description">Inspect available node and workflow management commands.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Command-line tools</p>
      <h2>Source build</h2>
      <p>Build <code>paxctl</code> from source, in the monorepo at <code>tools/paxctl</code>. Fork replacements prevent installation by version. You can also use a release executable.</p>
      <pre><code>{"cd tools/paxctl\ngo build -trimpath -o paxctl .\n./paxctl --version\n./paxctl chain-id https://api-mainnet-beta.paxeer.network"}</code></pre>
    </DocsLayout>
  )
}
