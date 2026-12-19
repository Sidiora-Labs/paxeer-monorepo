import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/contracts')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Chain contracts</h1>
        <p className="page-description">Inspect Solidity interfaces and compile chain contracts locally.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Chain and contracts</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>pax-chain</code>. The manifest points to a missing index.js, so use the source project for development.</p>
      <pre><code>{"npm install pax-chain"}</code></pre>
      <h2>Quickstart</h2>
      <p>In a separate empty directory with Git and Node.js, inspect the locked toolchain.</p>
      <pre><code>{"git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git\ncd paxeer-monorepo\ncd contracts\nnpm ci\nnpx hardhat --version"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>hardhat compile</code> to produce artifacts and <code>hardhat test</code> for local tests. See <Link href="/hardhat">the Hardhat guide</Link>.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>contracts</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
