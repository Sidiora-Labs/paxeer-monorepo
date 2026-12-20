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
      <h2>Release status</h2>
      <p>LayerX.Sdk 0.1.0 needs a build and test run with .NET 10 before publication.</p>
      <h2>Main calls</h2>
      <p>Use <code>PlatformClient</code> with <code>HumanHttpTransport</code>. Request a quote with <code>HumanMoveQuoteAsync</code> before an authorized commit.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/platform/dotnet</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
