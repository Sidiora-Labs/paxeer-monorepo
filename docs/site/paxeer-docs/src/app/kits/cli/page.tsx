import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/cli')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform CLI</h1>
        <p className="page-description">Inspect commands for accounts, receipts and program workspaces.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Release status</h2>
      <p>The layerx-platform-cli 0.1.0 command depends on the emulator and unpublished Rust crates.</p>
      <h2>Main calls</h2>
      <p><code>layerx new</code> creates a workspace. <code>layerx receipt get</code> reads execution evidence.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>tools/platform/cli</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
