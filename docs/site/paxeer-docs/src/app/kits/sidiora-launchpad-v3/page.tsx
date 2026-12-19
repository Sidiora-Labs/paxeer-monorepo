import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/sidiora-launchpad-v3')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Contract client v3</h1>
        <p className="page-description">Inspect the factory ABI and connect to a verified deployment.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / incipio</p>
      <h2>Install</h2>
      <p>Use the following commands after the next release.</p>
      <pre><code>{"npm init -y\nnpm install sidiora-launchpad-v3@0.1.0"}</code></pre>
      <h2>Quickstart</h2>
      <p>Save as check.mjs and run node check.mjs with Node.js 22 or later.</p>
      <pre><code>{"import { connectIncipio } from 'sidiora-launchpad-v3';\n\nconst api = await connectIncipio();\nconst { items } = await api.coins(1);\nconsole.log('chain', api.chainId, 'pools', items.length);\nif (items.length) {\n  const { poolAddress } = items[0];\n  const coin = await api.coin(poolAddress);\n  console.log('spotPriceUsdlRaw', coin.spotPriceUsdlRaw, coin.quality);\n  console.log('trades', (await api.trades(poolAddress, 1)).items.length);\n  const end = new Date();\n  const bars = await api.candles(poolAddress, '1d', new Date(end.getTime() - 7 * 86400000), end, 1);\n  console.log('candles', bars.items.length);\n}"}</code></pre>
      <h2>Source</h2>
      <p>See <code>sdk/launchpad/packages/sidiora-launchpad-v3</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
