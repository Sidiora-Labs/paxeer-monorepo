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
      <h2>Install</h2>
      <p>This platform package has a separate release schedule. Check <code>sdk/platform/dotnet</code> for availability before installing.</p>
      <pre><code>{"dotnet new console\ndotnet add package LayerX.Sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use .NET 10. Replace <code>Program.cs</code> with this example and run <code>dotnet run</code>.</p>
      <pre><code>{"using LayerX.Sdk;\nvar currency = JsonValue.String(\"PAX\");\nConsole.WriteLine(currency);"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>PlatformClient</code> with <code>HumanHttpTransport</code>. Request a quote with <code>HumanMoveQuoteAsync</code> before an authorized commit.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/platform/dotnet</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
