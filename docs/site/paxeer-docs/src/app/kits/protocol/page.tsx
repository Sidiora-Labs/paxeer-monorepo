import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/protocol')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Go contract bindings</h1>
        <p className="page-description">Check the incipio chain identifier and inspect deployment roles.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <p><code>github.com/Sidiora-Technologies/KindleLaunch/protocol</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
