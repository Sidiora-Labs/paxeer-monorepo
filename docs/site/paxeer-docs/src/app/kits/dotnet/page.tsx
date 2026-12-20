import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/dotnet')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for .NET</h1>
        <p className="page-description">Prepare JSON values for Human API operations in C#.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Source build</h2>
      <p>Build <code>LayerX.Sdk</code> from source, in the monorepo at <code>sdk/platform/dotnet</code>. The package is not in a registry.</p>
      <h2>Main calls</h2>
      <p>Use <code>PlatformClient</code> with <code>HumanHttpTransport</code>. Request a quote with <code>HumanMoveQuoteAsync</code> before an authorized commit.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/platform/dotnet</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
