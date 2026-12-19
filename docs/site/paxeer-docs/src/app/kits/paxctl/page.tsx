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
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>github.com/sei-protocol/seictl</code>.</p>
      <pre><code>{"git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git\ncd paxeer-monorepo\ncd tools/paxctl\ngo build -o seictl ."}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Git and Go. The executable retains its original name. Help requires no cluster credentials.</p>
      <pre><code>{"./seictl --help"}</code></pre>
      <h2>Main calls</h2>
      <p>Use the command list to locate configuration and reporting tools. Operations that change resources require operator authorization.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>tools/paxctl</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
