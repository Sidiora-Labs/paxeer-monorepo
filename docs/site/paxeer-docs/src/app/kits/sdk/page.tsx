import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Market SDK</h1>
        <p className="page-description">Check raw amounts before formatting them for display.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <p><code>@kindle/sdk</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
