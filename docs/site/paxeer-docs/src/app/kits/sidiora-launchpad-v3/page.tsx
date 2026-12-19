import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/sidiora-launchpad-v3')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Contract client v3</h1>
        <p className="page-description">Inspect the factory ABI and connect to a verified deployment.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>sidiora-launchpad-v3</code>. The current workspace manifest is private.</p>
      <pre><code>{"npm init -y\nnpm install sidiora-launchpad-v3"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Node.js 22, save this in the installation directory as <code>check.mjs</code> and run <code>node check.mjs</code>.</p>
      <pre><code>{"import { factoryAbi } from 'sidiora-launchpad-v3'\nconsole.log(factoryAbi.length)"}</code></pre>
      <h2>Main calls</h2>
      <p><code>deploymentFromManifest</code> reads deployment data. Use <code>validateDeployment</code> before <code>createLaunchpadClient</code> with a viem public client.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/launchpad/packages/sidiora-launchpad-v3</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
