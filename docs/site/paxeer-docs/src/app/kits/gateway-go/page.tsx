import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/gateway-go')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Chainflow for Go</h1>
        <p className="page-description">Access market, explorer and price feed services from Go.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Chainflow data gateway</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>chainflow-data-gateway</code>.</p>
      <pre><code>{"git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git\ncd paxeer-monorepo\ncd sdk/chainflow/go\ngo mod download"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Git and Go 1.25. The module path has no host, so use the checked-in workspace and inspect the services on Client. The consumer example under testdata shows the local module replacement.</p>
      <pre><code>{"go test ./... -run TestCoinGeckoListMarketsParamsCommaJoinsIDs\ngo doc Client"}</code></pre>
      <h2>Main calls</h2>
      <p><code>NewClient</code> accepts request options. With a configured REST credential, call <code>Gateway.ListHealth</code> with a context and check the error.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/chainflow/go</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
