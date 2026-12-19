import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/wallet-vault')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Wallet vault</h1>
        <p className="page-description">Apply local PIN checks and retry delays in a wallet client.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Paxport</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@paxeer/wallet-vault</code>.</p>
      <pre><code>{"npm init -y\nnpm install @paxeer/wallet-vault"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { pinWaitSeconds } from '@paxeer/wallet-vault'\nconsole.log(pinWaitSeconds(0))"}</code></pre>
      <h2>Main calls</h2>
      <p><code>isValidPin</code> checks the input format. <code>pinWaitSeconds</code> computes a delay from the failure count. Use <code>attemptPin</code> with persistent storage to enforce retries.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/wallet-vault</code>. See <code>sdk/wallet-vault/CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
