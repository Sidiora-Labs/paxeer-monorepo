import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/emulator')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Local emulator</h1>
        <p className="page-description">Explore the local environment without connecting to a live network.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>layerx-platform-emulator</code>. The emulator ships as a library in the CLI, with no standalone executable.</p>
      <pre><code>{"cargo install layerx-platform-cli"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use a current stable Rust toolchain. Check the available options before creating any local state.</p>
      <pre><code>{"layerx emulator --help"}</code></pre>
      <h2>Main calls</h2>
      <p><code>layerx emulator provision</code> prepares a local environment. <code>layerx emulator up</code> starts it. See <Link href="/emulator">Local emulator</Link> for options.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>tools/platform/emulator</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
