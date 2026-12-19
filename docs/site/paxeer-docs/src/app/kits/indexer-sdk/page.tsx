import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/indexer-sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Trade indexer</h1>
        <p className="page-description">Read recent trades for a pool through the indexer.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <p><code>indexer-sdk</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
