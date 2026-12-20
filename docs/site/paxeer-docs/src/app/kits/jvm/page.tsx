import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/jvm')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Platform for Java and Kotlin</h1>
        <p className="page-description">Read the chain registry with the Java and Kotlin SDK 0.1.0.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Platform clients and tools</p>
      <h2>Source build</h2>
      <p>Build <code>com.sidiora.layerx:layerx-sdk</code> from source, in the monorepo at <code>sdk/platform/jvm</code>. This Maven coordinate is not in a registry.</p>
      <p>With JDK 21 and Maven, install locally from the repository root.</p>
      <pre><code>{"mvn -f sdk/platform/jvm/pom.xml install"}</code></pre>
      <h2>Quickstart</h2>
      <p>Add the local SDK dependency at version 0.1.0 to your project POM. Save <a href="https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/sdk/platform/jvm/examples/quickstart/Quickstart.java">Quickstart.java</a> beside the POM. Run these commands to print the registered chain count in hexadecimal. The public query needs no wallet.</p>
      <pre><code>{"mvn dependency:build-classpath -Dmdep.outputFile=cp\njava -cp \"$(cat cp)\" Quickstart.java"}</code></pre>
      <h2>Main calls</h2>
      <p>Create <code>HttpProductionTransport</code> with separate origins. Use <code>ProductionClient.human</code> for requests and <code>LocalVerifier</code> for receipts.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/platform/jvm</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
