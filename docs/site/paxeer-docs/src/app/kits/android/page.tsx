import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/android')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Android</h1>
        <p className="page-description">Connect a mobile app to the Human API with brokered sessions.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Use this coordinate after the next release of <code>com.sidiora.layerx:layerx-android:0.1.0</code>.</p>
      <pre><code>{"mvn dependency:get -Dartifact=com.sidiora.layerx:layerx-android:0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Use Git, Maven and JDK 21 to run the source examples in the test suite. The install command downloads the artifact. Use the same coordinates in your project dependencies.</p>
      <pre><code>{"git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git\ncd paxeer-monorepo\nmvn -f sdk/integrations/android/examples/quickstart/pom.xml compile exec:java"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>BrokeredSessionTokenProvider</code> with <code>AndroidHttpTransport</code>. Track delivered events with <code>FileEventDeliveryStore</code>.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/integrations/android</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
