import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/next')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Next.js</h1>
        <p className="page-description">Expose payment and webhook routes from a server application.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-next@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 22 or later.</p>
      <pre><code>{"import { assertNoPublishedSecrets } from \"@sidiora/layerx-next\";\nimport { scanBundleArtifacts } from \"@sidiora/layerx-next/scan\";\n\nassertNoPublishedSecrets(process.env);\nconst rpc = \"https://api-mainnet-beta.paxeer.network\";\nconst response = await fetch(rpc, {\n  method: \"POST\", headers: { \"content-type\": \"application/json\" },\n  body: JSON.stringify({ jsonrpc: \"2.0\", id: 1, method: \"eth_chainId\", params: [] }),\n  signal: AbortSignal.timeout(10000),\n});\nif (!response.ok || (await response.json()).result !== \"0x7d\") throw Error(\"Check Paxeer RPC\");\nexport function GET() {\n  return Response.json({ network: \"eip155:125\" });\n}\nconst bytes = new Uint8Array(await GET().arrayBuffer());\nconst artifacts = [{ path: \"network.json\", bytes }];\nconst findings = scanBundleArtifacts({ artifacts, secretNames: [\"LAYERX_TOKEN\"], secretValues: [] });\nconsole.log(new TextDecoder().decode(bytes), findings);"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/integrations/next</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
