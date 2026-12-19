import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/agents')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Agent integrations</h1>
        <p className="page-description">Connect agent tools to an authenticated transport.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install @sidiora/layerx-agent-integrations@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 22 or later.</p>
      <pre><code>{"import { LAYERX_TOOLS } from \"@sidiora/layerx-agent-integrations\";\nimport { LayerXMcpServer, VerifiedEventQueue } from \"@sidiora/layerx-agent-integrations/mcp\";\n\nconst rpc = \"https://api-mainnet-beta.paxeer.network\";\nconst response = await fetch(rpc, {\n  method: \"POST\", headers: { \"content-type\": \"application/json\" },\n  body: JSON.stringify({ jsonrpc: \"2.0\", id: 1, method: \"eth_chainId\", params: [] }),\n  signal: AbortSignal.timeout(10000),\n});\nif (!response.ok || (await response.json()).result !== \"0x7d\") throw Error(\"Check Paxeer RPC\");\nconst server = new LayerXMcpServer({\n  integration: { tools: { definitions: LAYERX_TOOLS } },\n  eventQueue: new VerifiedEventQueue(),\n});\nconst reply = await server.handle({ jsonrpc: \"2.0\", id: 1, method: \"tools/list\" });\nconsole.log(\"eip155:125\", reply.result.tools.map(tool => tool.name));"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/integrations/agents</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
