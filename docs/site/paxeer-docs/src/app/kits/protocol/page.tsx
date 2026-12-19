import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/protocol')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Go contract bindings</h1>
        <p className="page-description">Check the incipio chain identifier and inspect deployment roles.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>github.com/Sidiora-Technologies/KindleLaunch/protocol</code>.</p>
      <pre><code>{"git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git\ncd paxeer-monorepo\ncd sdk/launchpad/protocol\ngo mod download"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Git and Go 1.25. The constant should be 125.</p>
      <pre><code>{"go doc ChainID\ngo doc Deployment.BoundContracts"}</code></pre>
      <h2>Main calls</h2>
      <p>Read <code>ChainID</code> before using <code>Deployment.BoundContracts</code> to resolve contract addresses.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/protocol</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
