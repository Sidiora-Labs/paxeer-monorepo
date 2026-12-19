import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/users-sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Public profiles</h1>
        <p className="page-description">Look up public wallet profiles and manage watchlists in incipio.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <p><code>users-sdk</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
