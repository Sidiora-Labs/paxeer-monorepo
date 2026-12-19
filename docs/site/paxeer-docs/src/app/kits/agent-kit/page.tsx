import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/agent-kit')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Agent kit</h1>
        <p className="page-description">List the available incipio tools before granting an agent access.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <p><code>@kindle/agent-kit</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
