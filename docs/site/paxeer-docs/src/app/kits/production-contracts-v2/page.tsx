import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/production-contracts-v2')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">API contracts v2</h1>
        <p className="page-description">Type-check a version two body before passing it to a transport.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <p><code>@kindle/production-contracts-v2</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
