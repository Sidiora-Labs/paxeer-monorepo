import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/wallet')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Paxport wallet</h1>
        <p className="page-description">Review EVM requests and access a signed-in wallet through Paxport.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Paxport</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@paxeer/wallet</code>.</p>
      <pre><code>{"npm init -y\nnpm install @paxeer/wallet"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { PaxeerWallet } from '@paxeer/wallet'\nconsole.log(typeof PaxeerWallet.prototype.reviewEvmTransaction)"}</code></pre>
      <h2>Main calls</h2>
      <p>Expect <code>function</code>. On a configured instance, call <code>getSession()</code> before <code>getWallet()</code>. Show the result of <code>reviewEvmTransaction()</code> to the user before requesting approval.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/wallet</code>. See <code>sdk/wallet/CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
