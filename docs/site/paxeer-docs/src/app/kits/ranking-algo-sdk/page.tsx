import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/ranking-algo-sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Rankings</h1>
        <p className="page-description">Discover supported ranking categories for market lists.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <p><code>ranking-algo-sdk</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
