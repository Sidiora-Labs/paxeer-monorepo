import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/spring')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Spring Boot</h1>
        <p className="page-description">Protect endpoints with a payment gate in a Spring application.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Source build</h2>
      <p>Build <code>com.sidiora.layerx:layerx-spring-boot-starter</code> from source, in the monorepo at <code>sdk/integrations/spring</code>. This Maven coordinate is not in a registry.</p>
      <p>With JDK 21 and Maven, install locally from the repository root.</p>
      <pre><code>{"mvn -f sdk/platform/jvm/pom.xml install\nmvn -f sdk/integrations/spring/pom.xml install"}</code></pre>
      <h2>Quickstart</h2>
      <pre><code>{"mvn -f sdk/integrations/spring/examples/quickstart/pom.xml compile exec:java"}</code></pre>
      <h2>Main calls</h2>
      <p><code>LayerXPaymentGateFilter</code> checks access to a <code>LayerXResource</code>. Use <code>X402</code> for wire types.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>sdk/integrations/spring</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
