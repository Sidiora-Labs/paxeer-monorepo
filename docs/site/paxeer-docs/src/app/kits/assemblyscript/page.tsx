import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/assemblyscript')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Programs in AssemblyScript</h1>
        <p className="page-description">Compile a deterministic amount check to WebAssembly.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Programs</p>
      <h2>Install</h2>
      <p>Publication is planned for the next release of <code>@sidiora/layerx-program-sdk</code>.</p>
      <pre><code>{"npm init -y\nnpm install assemblyscript@0.27.31 @sidiora/layerx-program-sdk"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save this as <code>check.ts</code> and run <code>npx asc check.ts -o check.wasm</code> with Node.js 22. The exported function returns true.</p>
      <pre><code>{"import { Amount } from \"./node_modules/@sidiora/layerx-program-sdk/assembly/index\";\nexport function empty(): bool {\n  return Amount.zero().isZero();\n}"}</code></pre>
      <h2>Main calls</h2>
      <p>Use <code>Amount.fromU64</code> for small amounts and <code>Amount.fromParts</code> for high and low words. <code>isZero()</code> tests the result.</p>
      <h2>Source and changes</h2>
      <p>In the <a href="https://github.com/Sidiora-Labs/paxeer-monorepo">public repository</a>, open <code>programs/sdk/assemblyscript</code>. See <code>CHANGELOG.md</code> for the changelog and the directory history for individual changes.</p>
    </DocsLayout>
  )
}
