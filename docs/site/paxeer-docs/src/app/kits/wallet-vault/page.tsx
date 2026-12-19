import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/wallet-vault')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Wallet vault</h1>
        <p className="page-description">Apply local PIN checks and retry delays in a wallet client.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Paxport</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @paxeer/wallet-vault@0.1.1"}</code></pre>
      <h2>Quickstart</h2>
      <p>Check the public interface without creating an account.</p>
      <pre><code>{"node --input-type=module -e \"import {deriveAccount} from '@paxeer/wallet-vault'; console.log(typeof deriveAccount)\""}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/wallet-vault</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
