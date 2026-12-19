import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/cosmos')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Cosmos client</h1>
        <p className="page-description">Encode native messages and query REST services from JavaScript.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Chain and contracts</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@pax-js/cosmos</code>. This checkout has no usable runtime entry point because the declared dist files are missing.</p>
      <pre><code>{"npm init -y\nnpm install @pax-js/cosmos"}</code></pre>
      <h2>Quickstart</h2>
      <p>After publication, check the REST exports with Node.js 22. A missing module means the build lacks generated files.</p>
      <pre><code>{"node --input-type=module -e \"import('@pax-js/cosmos/rest').then(m => console.log(Object.keys(m)))\""}</code></pre>
      <h2>Main calls</h2>
      <p>The manifest maps <code>/types/*</code>, <code>/encoding</code> and <code>/rest</code> to generated modules. Check the subpath before building a client.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/js</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
