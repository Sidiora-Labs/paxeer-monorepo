import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/names')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Paxeer Names</h1>
        <p className="page-description">Normalize a name and derive its registry key without connecting a wallet.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Chain and contracts</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@paxeer/names</code>.</p>
      <pre><code>{"npm init -y\nnpm install @paxeer/names"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { normalize, namehash } from '@paxeer/names'\nconst name = normalize('Alice.pax')\nconsole.log(name, namehash(name))"}</code></pre>
      <h2>Main calls</h2>
      <p><code>normalize</code> checks each label. <code>labelhash</code> hashes a single label. <code>namehash</code> combines labels into a registry key. Expect <code>alice.pax</code> and a 32-byte hex string.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/names</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
