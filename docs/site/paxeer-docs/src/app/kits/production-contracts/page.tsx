import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/production-contracts')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">API contracts</h1>
        <p className="page-description">Validate an API payload against the version one schema.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@kindle/production-contracts</code>. The current workspace manifest is private.</p>
      <pre><code>{"npm init -y\nnpm install @kindle/production-contracts"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { validateContract } from '@kindle/production-contracts'\nconsole.log(validateContract('UInt256', '125'))"}</code></pre>
      <h2>Main calls</h2>
      <p>Expect true. <code>validateContract</code> returns a boolean for a known schema. <code>decodeContract</code> returns typed data or throws.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/production-contracts</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
