import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/jvm')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for Java and Kotlin</h1>
        <p className="page-description">Connect Java and Kotlin services to the Human and agent APIs.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>com.sidiora.layerx:layerx-sdk:0.1.0</code>.</p>
      <pre><code>{"mvn dependency:get -Dartifact=com.sidiora.layerx:layerx-sdk:0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Git, Maven and JDK 21 to run the source examples in the test suite. The install command downloads the artifact. Use the same coordinates in your project dependencies.</p>
      <pre><code>{"git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git\ncd paxeer-monorepo\nmvn -f sdk/platform/jvm/pom.xml test"}</code></pre>
      <h2>Main calls</h2>
      <p>Create <code>HttpProductionTransport</code> with separate origins. Use <code>ProductionClient.human</code> for requests and <code>LocalVerifier</code> for receipts.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/platform/jvm</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
