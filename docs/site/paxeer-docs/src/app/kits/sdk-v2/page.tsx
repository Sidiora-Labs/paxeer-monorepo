import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/sdk-v2')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Market SDK v2</h1>
        <p className="page-description">Type-check a version two request before passing it to a transport.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@kindle/sdk-v2</code>. This private package has a types-only entry point and no runtime calls.</p>
      <pre><code>{"npm init -y\nnpm install typescript @kindle/sdk-v2"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Node.js 22. Save as <code>check.mts</code> and run <code>npx tsc --noEmit --skipLibCheck --module nodenext check.mts</code>. Expect no errors.</p>
      <pre><code>{"import type { AccountExportRequest } from '@kindle/sdk-v2'\nconst input: AccountExportRequest = { format: 'json', includeMedia: false }\nexport { input }"}</code></pre>
      <h2>Main calls</h2>
      <p><code>AccountExportRequest</code> constrains format and media selection. <code>AccountExportResponse</code> describes the result. Validate untrusted JSON separately.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/sdk-v2</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
