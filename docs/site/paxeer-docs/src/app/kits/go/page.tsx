import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/go')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for Go</h1>
        <p className="page-description">Validate an idempotency key before sending a payment request.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Release status</h2>
      <p>Go 0.1.0 is on hold because its module path points to a repository that does not contain the client.</p>
      <h2>Main calls</h2>
      <p>Use <code>NewHumanHTTPTransport</code> with an authorization callback and <code>NewClient</code> to create a client. Reuse the same key on retries.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/platform/go</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
