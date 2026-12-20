<!-- Source: https://docs.paxeer.app/kits/ -->

# SDKs and tools

Choose a client for your language, connect a wallet, build a program or integrate incipio.

Start with [Connect to the network](https://docs.paxeer.app/connect) to check chain ID 125. Use registry commands after the listed version ships. Check each page for source-only packages and release dependencies.

## Chain and contracts

- [Cosmos client](https://docs.paxeer.app/kits/cosmos) — Encode native messages and query REST services from JavaScript.

- [Paxeer Names](https://docs.paxeer.app/kits/names) — Normalize a name and derive its registry key without connecting a wallet.

- [Chain contracts](https://docs.paxeer.app/kits/contracts) — Inspect Solidity interfaces and compile chain contracts locally.

## Paxport

- [Paxport wallet](https://docs.paxeer.app/kits/wallet) — Review EVM requests and access a signed-in wallet through Paxport.

- [Wallet core](https://docs.paxeer.app/kits/wallet-core) — Share contacts and approval models between wallet clients.

- [Wallet vault](https://docs.paxeer.app/kits/wallet-vault) — Apply local PIN checks and retry delays in a wallet client.

## Server and agent integrations

- [Agent integrations](https://docs.paxeer.app/kits/agents) — Connect agent tools to an authenticated transport.

- [Express](https://docs.paxeer.app/kits/express) — Protect Express resources with payment and webhook middleware.

- [Next.js](https://docs.paxeer.app/kits/next) — Expose payment and webhook routes from a server application.

- [Agent middleware](https://docs.paxeer.app/kits/agent) — Apply budgets and receipt checks to agent spending.

- [Buyer middleware](https://docs.paxeer.app/kits/buyer) — Evaluate payment offers and check receipt evidence.

- [Merchant middleware](https://docs.paxeer.app/kits/merchant) — Handle merchant checkout sessions and settlement webhooks.

- [Seller middleware](https://docs.paxeer.app/kits/seller) — Release paid content only after checking payment evidence.

- [FastAPI](https://docs.paxeer.app/kits/fastapi) — Protect Python routes and validate webhook configuration.

- [Spring Boot](https://docs.paxeer.app/kits/spring) — Protect endpoints with a payment gate in a Spring application.

- [Android](https://docs.paxeer.app/kits/android) — Connect a mobile app to the Human API with brokered sessions.

- [iOS](https://docs.paxeer.app/kits/ios) — Check payment evidence on iOS before displaying a settled state.

## Chainflow data gateway

- [Chainflow for TypeScript](https://docs.paxeer.app/kits/gateway-ts) — Inspect gateway resources for market data and price feeds.

- [Chainflow for Python](https://docs.paxeer.app/kits/gateway-python) — Prepare a synchronous or asynchronous market data client.

- [Chainflow for Rust](https://docs.paxeer.app/kits/gateway-rust) — Configure an asynchronous gateway client and retry policy.

- [Chainflow for Go](https://docs.paxeer.app/kits/gateway-go) — Access market, explorer and price feed services from Go.

## Programs

- [Programs in Rust](https://docs.paxeer.app/kits/program-rust) — Represent program amounts exactly with checked integer arithmetic.

- [Programs in AssemblyScript](https://docs.paxeer.app/kits/assemblyscript) — Compile a deterministic amount check to WebAssembly.

## Platform clients and tools

- [Platform for TypeScript](https://docs.paxeer.app/kits/typescript) — Prepare an idempotent operation for the Human API.

- [Platform for Python](https://docs.paxeer.app/kits/python) — Prepare Python payment requests and read execution evidence.

- [Platform for Rust](https://docs.paxeer.app/kits/rust) — Select a registration tenant and prepare a node connection.

- [Platform for Go](https://docs.paxeer.app/kits/go) — Go 0.1.0 is on hold because its module path points to a repository that does not contain the client.

- [Platform for Java and Kotlin](https://docs.paxeer.app/kits/jvm) — Read the chain registry with the Java and Kotlin SDK 0.1.0.

- [Platform for Swift](https://docs.paxeer.app/kits/swift) — Read the chain registry with LayerXSDK 0.1.0 from source.

- [Platform for .NET](https://docs.paxeer.app/kits/dotnet) — LayerX.Sdk 0.1.0 needs a build and test run with .NET 10 before publication.

- [Platform CLI](https://docs.paxeer.app/kits/cli) — The layerx-platform-cli 0.1.0 command depends on the emulator and unpublished Rust crates.

- [Local emulator](https://docs.paxeer.app/kits/emulator) — The layerx-platform-emulator 0.1.0 library requires unpublished Rust crates and the native LayerX core.

## Command-line tools

- [Names CLI](https://docs.paxeer.app/kits/names-cli) — Check that a published site matches its registry entry.

- [Node client CLI](https://docs.paxeer.app/kits/layerxctl) — Read pending EVM state or inspect a specific block.

- [Node operations CLI](https://docs.paxeer.app/kits/paxctl) — Inspect available node and workflow management commands.

- [Program linter](https://docs.paxeer.app/kits/lint) — Check a guest project and its compiled artifact against the program ABI.

## incipio

- [Contract client v3](https://docs.paxeer.app/kits/sidiora-launchpad-v3) — Inspect the factory ABI and connect to a verified deployment.
