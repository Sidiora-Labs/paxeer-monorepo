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
      <h2>Install</h2>
      <p>This platform package has a separate release schedule. Check <code>sdk/platform/go</code> for availability before installing.</p>
      <pre><code>{"go mod init demo\ngo get github.com/Sidiora-Labs/LayerX-Network/sdk/platform/go"}</code></pre>
      <h2>Quickstart</h2>
      <p>With Go 1.25, save this as <code>main.go</code> and run <code>go run .</code>. Expect true.</p>
      <pre><code>{"package main\nimport (\n    \"fmt\"\n    sdk \"github.com/Sidiora-Labs/LayerX-Network/sdk/platform/go\"\n)\nfunc main() {\n    _, err := sdk.NewIdempotencyKey(\"checkout-125\")\n    fmt.Println(err == nil)\n}"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>NewHumanHTTPTransport</code> with an authorization callback and <code>NewClient</code> to create a client. Reuse the same key on retries.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/platform/go</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
