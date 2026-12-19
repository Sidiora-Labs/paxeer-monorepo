import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/candles-sdk')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Candles</h1>
        <p className="page-description">Choose a supported chart resolution before requesting history.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <p><code>candles-sdk</code> is internal and is not offered as a public package.</p>
    </DocsLayout>
  )
}
