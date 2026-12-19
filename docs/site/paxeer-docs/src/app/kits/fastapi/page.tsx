import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/fastapi')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">FastAPI</h1>
        <p className="page-description">Protect Python routes and validate webhook configuration.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Server and agent integrations</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"python3 -m venv .venv\n. .venv/bin/activate\npython -m pip install layerx-fastapi==0.1.0 httpx"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.py and run python check.py.</p>
      <pre><code>{"import json\nfrom urllib.request import Request, urlopen\nfrom fastapi import FastAPI\nfrom fastapi.testclient import TestClient\nfrom layerx_fastapi import canonical_json\n\napp = FastAPI()\n\n@app.get(\"/network\")\ndef network():\n    body = canonical_json({\"jsonrpc\": \"2.0\", \"id\": 1, \"method\": \"eth_chainId\", \"params\": []})\n    request = Request(\"https://api-mainnet-beta.paxeer.network\", body.encode(),\n                      {\"Content-Type\": \"application/json\"})\n    with urlopen(request, timeout=10) as response:\n        if json.load(response).get(\"result\") != \"0x7d\":\n            raise RuntimeError(\"Check Paxeer RPC\")\n    return {\"network\": \"eip155:125\"}\n\nwith TestClient(app) as client:\n    print(client.get(\"/network\").raise_for_status().json())"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/integrations/fastapi</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
