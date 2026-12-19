import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">SDKs and tools</h1>
        <p className="page-description">Choose a client for your language, connect a wallet, build a program or integrate incipio.</p>
      </div>
      <p>Start with <Link href="/connect">Connect to the network</Link> to check chain ID 125. Registry commands apply from the next release. Each page names its source and shows what you can check locally.</p>
      <h2>Chain and contracts</h2>
      <ul>
        <li><Link href="/kits/cosmos">Cosmos client</Link> — Encode native messages and query REST services from JavaScript.</li>
        <li><Link href="/kits/names">Paxeer Names</Link> — Normalize a name and derive its registry key without connecting a wallet.</li>
        <li><Link href="/kits/contracts">Chain contracts</Link> — Inspect Solidity interfaces and compile chain contracts locally.</li>
      </ul>
      <h2>Paxport</h2>
      <ul>
        <li><Link href="/kits/wallet">Paxport wallet</Link> — Review EVM requests and access a signed-in wallet through Paxport.</li>
        <li><Link href="/kits/wallet-core">Wallet core</Link> — Share contacts and approval models between wallet clients.</li>
        <li><Link href="/kits/wallet-vault">Wallet vault</Link> — Apply local PIN checks and retry delays in a wallet client.</li>
      </ul>
      <h2>Server and agent integrations</h2>
      <ul>
        <li><Link href="/kits/agents">Agent integrations</Link> — Connect agent tools to an authenticated transport.</li>
        <li><Link href="/kits/express">Express</Link> — Protect Express resources with payment and webhook middleware.</li>
        <li><Link href="/kits/next">Next.js</Link> — Expose payment and webhook routes from a server application.</li>
        <li><Link href="/kits/agent">Agent middleware</Link> — Apply budgets and receipt checks to agent spending.</li>
        <li><Link href="/kits/buyer">Buyer middleware</Link> — Evaluate payment offers and check receipt evidence.</li>
        <li><Link href="/kits/merchant">Merchant middleware</Link> — Handle merchant checkout sessions and settlement webhooks.</li>
        <li><Link href="/kits/seller">Seller middleware</Link> — Release paid content only after checking payment evidence.</li>
        <li><Link href="/kits/fastapi">FastAPI</Link> — Protect Python routes and validate webhook configuration.</li>
        <li><Link href="/kits/spring">Spring Boot</Link> — Protect endpoints with a payment gate in a Spring application.</li>
        <li><Link href="/kits/android">Android</Link> — Connect a mobile app to the Human API with brokered sessions.</li>
        <li><Link href="/kits/ios">iOS</Link> — Check payment evidence on iOS before displaying a settled state.</li>
      </ul>
      <h2>Chainflow data gateway</h2>
      <ul>
        <li><Link href="/kits/gateway-ts">Chainflow for TypeScript</Link> — Inspect gateway resources for market data and price feeds.</li>
        <li><Link href="/kits/gateway-python">Chainflow for Python</Link> — Prepare a synchronous or asynchronous market data client.</li>
        <li><Link href="/kits/gateway-rust">Chainflow for Rust</Link> — Configure an asynchronous gateway client and retry policy.</li>
        <li><Link href="/kits/gateway-go">Chainflow for Go</Link> — Access market, explorer and price feed services from Go.</li>
      </ul>
      <h2>Programs</h2>
      <ul>
        <li><Link href="/kits/program-rust">Programs in Rust</Link> — Represent program amounts exactly with checked integer arithmetic.</li>
        <li><Link href="/kits/assemblyscript">Programs in AssemblyScript</Link> — Compile a deterministic amount check to WebAssembly.</li>
      </ul>
      <h2>Platform clients and tools</h2>
      <ul>
        <li><Link href="/kits/typescript">Platform for TypeScript</Link> — Prepare an idempotent operation for the Human API.</li>
        <li><Link href="/kits/python">Platform for Python</Link> — Prepare Python payment requests and read execution evidence.</li>
        <li><Link href="/kits/rust">Platform for Rust</Link> — Select a registration tenant and prepare a node connection.</li>
        <li><Link href="/kits/go">Platform for Go</Link> — Validate an idempotency key before sending a payment request.</li>
        <li><Link href="/kits/jvm">Platform for Java and Kotlin</Link> — Connect Java and Kotlin services to the Human and agent APIs.</li>
        <li><Link href="/kits/swift">Platform for Swift</Link> — Quote payments and verify execution receipts from Swift.</li>
        <li><Link href="/kits/dotnet">Platform for .NET</Link> — Prepare JSON values for Human API operations in C#.</li>
        <li><Link href="/kits/cli">Platform CLI</Link> — Inspect commands for accounts, receipts and program workspaces.</li>
        <li><Link href="/kits/emulator">Local emulator</Link> — Explore the local environment without connecting to a live network.</li>
      </ul>
      <h2>Command-line tools</h2>
      <ul>
        <li><Link href="/kits/names-cli">Names CLI</Link> — Check that a published site matches its registry entry.</li>
        <li><Link href="/kits/layerxctl">Node client CLI</Link> — Read pending EVM state or inspect a specific block.</li>
        <li><Link href="/kits/paxctl">Node operations CLI</Link> — Inspect available node and workflow management commands.</li>
        <li><Link href="/kits/cosmovisor">Cosmovisor</Link> — Supervise a node binary across scheduled upgrades.</li>
        <li><Link href="/kits/lint">Program linter</Link> — Check a guest project and its compiled artifact against the program ABI.</li>
      </ul>
      <h2>incipio</h2>
      <ul>
        <li><Link href="/kits/sdk">Market SDK</Link> — Check raw amounts before formatting them for display.</li>
        <li><Link href="/kits/agent-kit">Agent kit</Link> — List the available incipio tools before granting an agent access.</li>
        <li><Link href="/kits/production-contracts">API contracts</Link> — Validate an API payload against the version one schema.</li>
        <li><Link href="/kits/sdk-v2">Market SDK v2</Link> — Type-check a version two request before passing it to a transport.</li>
        <li><Link href="/kits/production-contracts-v2">API contracts v2</Link> — Type-check a version two body before passing it to a transport.</li>
        <li><Link href="/kits/sidiora-launchpad-v3">Contract client v3</Link> — Inspect the factory ABI and connect to a verified deployment.</li>
        <li><Link href="/kits/candles-sdk">Candles</Link> — Choose a supported chart resolution before requesting history.</li>
        <li><Link href="/kits/ranking-algo-sdk">Rankings</Link> — Discover supported ranking categories for market lists.</li>
        <li><Link href="/kits/indexer-sdk">Trade indexer</Link> — Read recent trades for a pool through the indexer.</li>
        <li><Link href="/kits/metadata-sdk">Token metadata</Link> — Check response size limits before uploading token metadata.</li>
        <li><Link href="/kits/stats-sdk">Pool statistics</Link> — Read one or several pool summaries through the statistics service.</li>
        <li><Link href="/kits/users-sdk">Public profiles</Link> — Look up public wallet profiles and manage watchlists in incipio.</li>
        <li><Link href="/kits/protocol">Go contract bindings</Link> — Check the incipio chain identifier and inspect deployment roles.</li>
      </ul>
    </DocsLayout>
  )
}
