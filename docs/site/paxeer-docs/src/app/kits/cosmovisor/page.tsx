import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/cosmovisor')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Cosmovisor</h1>
        <p className="page-description">Supervise a node binary across scheduled upgrades.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Command-line tools</p>
      <p><code>github.com/Sidiora-Labs/Paxeer-X-Network/sdk/cosmovisor</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
