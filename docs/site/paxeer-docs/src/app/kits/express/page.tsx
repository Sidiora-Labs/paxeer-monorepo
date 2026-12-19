import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/express')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Express</h1>
        <p className="page-description">Protect Express resources with payment and webhook middleware.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-express@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 22 or later.</p>
      <pre><code>{"import express from \"express\";\nimport { once } from \"node:events\";\nimport { assertNoPublishedSecrets, offerPurposeHash } from \"@sidiora/layerx-express\";\n\nassertNoPublishedSecrets(process.env);\nconst rpc = \"https://api-mainnet-beta.paxeer.network\";\nconst response = await fetch(rpc, {\n  method: \"POST\", headers: { \"content-type\": \"application/json\" },\n  body: JSON.stringify({ jsonrpc: \"2.0\", id: 1, method: \"eth_chainId\", params: [] }),\n  signal: AbortSignal.timeout(10000),\n});\nif (!response.ok || (await response.json()).result !== \"0x7d\") throw Error(\"Check Paxeer RPC\");\nconst app = express();\napp.get(\"/network\", (_, res) => res.json({ network: \"eip155:125\", purpose: offerPurposeHash(rpc) }));\nconst server = app.listen(0, \"127.0.0.1\");\nawait once(server, \"listening\");\ntry {\n  console.log(await (await fetch(`http://127.0.0.1:${server.address().port}/network`)).json());\n} finally {\n  server.close();\n}"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/integrations/express</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
