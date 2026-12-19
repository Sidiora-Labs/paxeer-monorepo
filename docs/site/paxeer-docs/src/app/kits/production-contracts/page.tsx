import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/production-contracts')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">API contracts</h1>
        <p className="page-description">Validate an API payload against the version one schema.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <p><code>@kindle/production-contracts</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
