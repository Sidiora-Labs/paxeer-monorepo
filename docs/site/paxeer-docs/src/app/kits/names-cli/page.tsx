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
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @paxeer/names-cli@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Check the network and compute a name locally.</p>
      <pre><code>{"npx paxnames inspect --name example.pax --rpc https://api-mainnet-beta.paxeer.network"}</code></pre>
      <h2>Source</h2>
      <p>See <code>tools/names</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
