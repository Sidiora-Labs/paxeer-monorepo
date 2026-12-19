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
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install --save-dev assemblyscript@0.27.31 @sidiora/layerx-program-sdk@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as guest.ts and compile with the supplied settings.</p>
      <pre><code>{"import { acceptCallInput, reserveCallInput } from \"@sidiora/layerx-program-sdk\";\n\nexport function layerx_main(input: i64): i64 { return input & 255; }\nexport function layerx_reserve(length: i32): i32 { return reserveCallInput(length); }\nexport function layerx_call(ptr: i32, length: i32): i32 {\n  return acceptCallInput(ptr, length);\n}"}</code></pre>
      <pre><code>{"npx asc guest.ts --config node_modules/@sidiora/layerx-program-sdk/asconfig.json --outFile guest.wasm\nnpx layerx-determinism-lint --abi-version 1 guest.ts guest.wasm"}</code></pre>
      <h2>Source</h2>
      <p>See <code>programs/sdk/assemblyscript</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
