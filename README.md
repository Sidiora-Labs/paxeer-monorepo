<h1 align="center">
Paxeer X Network

<img src="https://www.paxeer.network/_astro/payment-exchange.CIktxIZD_Z2iFKLA.webp">
</h1>

Paxeer X Network is a distributed HyperState Machine for payments, code execution and intent routing, developed by Sidiora Labs. The LayerX kernel is the core of the network and runs inside every `paxd` node. It executes each transaction when it arrives, assigns the next position in one global sequence and returns a signed execution receipt before any block is voted. It builds every block: the proposed block is the sealed sequence, with the signed sequence batch first and the executed transactions behind it in sequence order. Validators check that batch and the pinned proposer, replay the block and commit it; they do not select or order transactions. `paxd` uses EVM chain identifier **125** (`0x7d`) and native token **PAX**.

What runs on the kernel:

- [Native payments](modules/layerxpay/) with escrow, budgets, streams and services.
- [Spot](modules/spot/) and [perpetual markets](modules/perps/).
- [Rust programs](programs/).
- [Agents](modules/layerxagent/) with delegated authority and the [pooled inference market](programs/crates/layerx-programs-ai-market/).
- [Sub-chains](modules/layerxchains/) as tenant domains of the same sequence.
- [The EVM](modules/evm/) with its native precompiles.
- [The bridge](modules/layerxbridge/).

## Repository layout

| Directory | Holds | Page |
| --- | --- | --- |
| [`admin/`](admin/README.md) | Node administration tools and commands. | [README](admin/README.md) |
| [`api/`](api/README.md) | Protobuf API definitions and generated interfaces. | [README](api/README.md) |
| [`apps/`](apps/README.md) | User-facing Paxeer applications. | [README](apps/README.md) |
| [`cmd/`](cmd/README.md) | Paxeer command-line tools. | [README](cmd/README.md) |
| [`consensus/`](consensus/README.md) | The network consensus engine. | [README](consensus/README.md) |
| [`contracts/`](contracts/README.md) | On-chain contracts and contract tests. | [README](contracts/README.md) |
| [`core/`](core/README.md) | Pinned core dependencies. | [README](core/README.md) |
| [`custodyproof/`](custodyproof/README.md) | Custody proof types and verification. | [README](custodyproof/README.md) |
| [`daemon/`](daemon/README.md) | The `paxd` daemon and node entry point. | [README](daemon/README.md) |
| [`deploy/`](deploy/README.md) | Deployment configuration and manifests. | [README](deploy/README.md) |
| [`docker/`](docker/README.md) | Docker images and local container setup. | [README](docker/README.md) |
| [`docs/`](docs/README.md) | Network documentation and the documentation site. | [README](docs/README.md) |
| [`engine/`](engine/README.md) | Execution engine components. | [README](engine/README.md) |
| [`include/`](include/README.md) | LayerX kernel headers. | [README](include/README.md) |
| [`interchain/`](interchain/README.md) | IBC and interchain integration. | [README](interchain/README.md) |
| [`layerxproof/`](layerxproof/README.md) | LayerX proof codecs and verification. | [README](layerxproof/README.md) |
| [`migrations/`](migrations/README.md) | SQLite projection and import schemas. | [README](migrations/README.md) |
| [`modules/`](modules/README.md) | Paxeer X chain modules. | [README](modules/README.md) |
| [`node/`](node/README.md) | Paxeer node application wiring. | [README](node/README.md) |
| [`precompiles/`](precompiles/README.md) | EVM precompiles for native chain capabilities. | [README](precompiles/README.md) |
| [`programs/`](programs/README.md) | LayerX Programs runtime, guests and SDKs. | [README](programs/README.md) |
| [`rpc/`](rpc/README.md) | EVM JSON-RPC services. | [README](rpc/README.md) |
| [`scripts/`](scripts/README.md) | Build, CI, release and workspace scripts. | [README](scripts/README.md) |
| [`sdk/`](sdk/README.md) | Paxeer client SDKs, [installation commands](sdk/README.md#install-client-kits) and integrations. | [README](sdk/README.md) |
| [`services/`](services/README.md) | Off-chain network services. | [README](services/README.md) |
| [`src/`](src/README.md) | LayerX kernel implementation. | [README](src/README.md) |
| [`storage/`](storage/README.md) | PaxDB storage and state commitment. | [README](storage/README.md) |
| [`tests/`](tests/README.md) | Network, kernel, integration and protocol tests. | [README](tests/README.md) |
| [`tools/`](tools/README.md) | Developer and operator tools. | [README](tools/README.md) |
| [`utils/`](utils/README.md) | Shared node utilities. | [README](utils/README.md) |
| [`wasm/`](wasm/README.md) | The embedded CosmWasm module. | [README](wasm/README.md) |
| [`wasm-runtime/`](wasm-runtime/README.md) | The CosmWasm Go and Rust runtime wrapper. | [README](wasm-runtime/README.md) |

## Architecture

```mermaid
flowchart LR
    Client["Client"] -->|signed transaction| Node["paxd node"]
    Node --> Kernel["LayerX kernel"]
    Kernel -->|executes on the open layer and assigns the sequence position| Receipt["signed execution receipt"]
    Receipt --> Client
    Kernel -->|seals open layer| Proposed["proposed block"]
    Proposed --> Validators["validators"]
    Validators -->|check and commit| Committed["committed block"]
    Committed --> State["final state"]
    Kernel --- EVM["EVM and native precompiles"]
    Kernel --- Native["native modules"]
    Kernel --- Rust["Rust programs"]
    Kernel --- Domains["sub-chain domains"]
```

1. A client sends a signed transaction to `paxd`, and the kernel executes it on the open layer.
2. The kernel assigns the next global sequence position and returns a signed receipt; the transaction is **submitted** until that receipt exists, then **receipted**.
3. The kernel seals the layer into the proposed block, placing the signed sequence batch first and transactions in sequence order; validators check the batch and pinned proposer, replay, and commit.
4. Once its block is committed, the receipt is **committed** and the block supplies final state.

## Quick start

Build the node from the repository root:

```sh
make paxd-build
```

Run the repository’s Paxeer test target:

```sh
make paxeer-test
```

## Documentation

- [Documentation overview](docs/README.md)
- [Network reference](docs/readme/NETWORK.md)
- [Paxeer Xtrades trading workspace](apps/perps/README.md)
- [Documentation site](docs/site/)
- [System documentation index](docs/system/INDEX.md), including [chain modules](docs/system/chain-modules.md), [kernel modules](docs/system/kernel-modules.md), [precompiles](docs/system/precompiles.md), [RPC](docs/system/rpc.md), [routes](docs/system/routes.md), [SDK](docs/system/sdk.md), [CLI](docs/system/cli.md), and [governance](docs/system/governance.md)

## SDKs

### npm

[![@sidioralabs/chainflow-data-gateway on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//chainflow-data-gateway.svg)](https://www.npmjs.com/package/@sidioralabs/chainflow-data-gateway)
[![@sidioralabs/designx-ui on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//designx-ui.svg)](https://www.npmjs.com/package/@sidioralabs/designx-ui)
[![@sidioralabs/incipio on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//incipio.svg)](https://www.npmjs.com/package/@sidioralabs/incipio)
[![@sidioralabs/layerx-agent-integrations on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-agent-integrations.svg)](https://www.npmjs.com/package/@sidioralabs/layerx-agent-integrations)
[![@sidioralabs/layerx-agent-middleware on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-agent-middleware.svg)](https://www.npmjs.com/package/@sidioralabs/layerx-agent-middleware)
[![@sidioralabs/layerx-buyer-middleware on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-buyer-middleware.svg)](https://www.npmjs.com/package/@sidioralabs/layerx-buyer-middleware)
[![@sidioralabs/layerx-express on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-express.svg)](https://www.npmjs.com/package/@sidioralabs/layerx-express)
[![@sidioralabs/layerx-merchant-middleware on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-merchant-middleware.svg)](https://www.npmjs.com/package/@sidioralabs/layerx-merchant-middleware)
[![@sidioralabs/layerx-next on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-next.svg)](https://www.npmjs.com/package/@sidioralabs/layerx-next)
[![@sidioralabs/layerx-program-sdk on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-program-sdk.svg)](https://www.npmjs.com/package/@sidioralabs/layerx-program-sdk)
[![@sidioralabs/layerx-sdk on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-sdk.svg)](https://www.npmjs.com/package/@sidioralabs/layerx-sdk)
[![@sidioralabs/layerx-seller-middleware on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-seller-middleware.svg)](https://www.npmjs.com/package/@sidioralabs/layerx-seller-middleware)
[![@sidioralabs/pax-chain on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//pax-chain.svg)](https://www.npmjs.com/package/@sidioralabs/pax-chain)
[![@sidioralabs/pax-cosmos on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//pax-cosmos.svg)](https://www.npmjs.com/package/@sidioralabs/pax-cosmos)
[![@sidioralabs/paxeer-names on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//paxeer-names.svg)](https://www.npmjs.com/package/@sidioralabs/paxeer-names)
[![@sidioralabs/paxeer-names-cli on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//paxeer-names-cli.svg)](https://www.npmjs.com/package/@sidioralabs/paxeer-names-cli)
[![@sidioralabs/paxeer-wallet on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//paxeer-wallet.svg)](https://www.npmjs.com/package/@sidioralabs/paxeer-wallet)
[![@sidioralabs/paxeer-wallet-core on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//paxeer-wallet-core.svg)](https://www.npmjs.com/package/@sidioralabs/paxeer-wallet-core)
[![@sidioralabs/paxeer-wallet-vault on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//paxeer-wallet-vault.svg)](https://www.npmjs.com/package/@sidioralabs/paxeer-wallet-vault)
[![@sidioralabs/rex on npm](https://supabase.paxeer.app/storage/v1/object/public/ss//rex.svg)](https://www.npmjs.com/package/@sidioralabs/rex)

### PyPI

[![sidioralabs-layerx-fastapi on PyPI](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-fastapi.svg)](https://pypi.org/project/sidioralabs-layerx-fastapi/)
[![sidioralabs-layerx-sdk on PyPI](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-sdk.svg)](https://pypi.org/project/sidioralabs-layerx-sdk/)
[![sidioralabs-chainflow-data-gateway on PyPI](https://supabase.paxeer.app/storage/v1/object/public/ss//chainflow-data-gateway.svg)](https://pypi.org/project/sidioralabs-chainflow-data-gateway/)

### crates.io

[![sidioralabs-chainflow-data-gateway on crates.io](https://supabase.paxeer.app/storage/v1/object/public/ss//chainflow-data-gateway.svg)](https://crates.io/crates/sidioralabs-chainflow-data-gateway)
[![sidioralabs-layerx-crypto on crates.io](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-crypto.svg)](https://crates.io/crates/sidioralabs-layerx-crypto)
[![sidioralabs-layerx-program-sdk on crates.io](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-program-sdk.svg)](https://crates.io/crates/sidioralabs-layerx-program-sdk)
[![sidioralabs-layerx-types on crates.io](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-types.svg)](https://crates.io/crates/sidioralabs-layerx-types)
[![sidioralabs-layerx-wire on crates.io](https://supabase.paxeer.app/storage/v1/object/public/ss//layerx-wire.svg)](https://crates.io/crates/sidioralabs-layerx-wire)
## Community

- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Support](SUPPORT.md)
- [Governance](GOVERNANCE.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- 
<h1 align="center">
Paxeer X is distributed under the terms of the Apache License 2.0 .
</h1>
