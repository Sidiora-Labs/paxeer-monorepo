import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/cosmovisor')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Cosmovisor</h1>
        <p className="page-description">Supervise a node binary across scheduled upgrades.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Command-line tools</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>github.com/Sidiora-Labs/Paxeer-X-Network/sdk/cosmovisor</code>.</p>
      <pre><code>{"git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git\ncd paxeer-monorepo\nmake -C sdk cosmovisor"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Git, Make and Go. Inspect the built executable without starting a node.</p>
      <pre><code>{"go version -m sdk/cosmovisor/cosmovisor"}</code></pre>
      <h2>Main calls</h2>
      <p>Configure <code>DAEMON_NAME</code> and <code>DAEMON_HOME</code> before starting the supervisor. It forwards arguments to the daemon.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/cosmovisor</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
