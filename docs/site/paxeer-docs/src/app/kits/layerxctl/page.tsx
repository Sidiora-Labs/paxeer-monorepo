import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/layerxctl')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Node client CLI</h1>
        <p className="page-description">Read pending EVM state or inspect a specific block.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Command-line tools</p>
      <h2>Install</h2>
      <p>The next release includes <code>layerxctl</code> as source. This crate disables registry publication. Build it from source.</p>
      <pre><code>{"git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git\ncd paxeer-monorepo\ncargo install --path cmd/layerxctl"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Git and Rust on Unix. Set CONTRACT to a 20-byte target in hex, CALLDATA to ABI-encoded read input and ROOT_DER to a trusted DER certificate file for the HTTPS node. See <Link href="/connect">Connect to the network</Link>.</p>
      <pre><code>{"layerxctl read-state --rpc-url \"$PAXEER_RPC_URL\" --to \"$CONTRACT\" --data \"$CALLDATA\" --ca-cert \"$ROOT_DER\""}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>read-state</code> with <code>--block-height</code> for a historical read. The separate <code>submit</code> command broadcasts signed bytes.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>cmd/layerxctl</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
