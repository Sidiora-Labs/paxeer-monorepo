# layerx-mcp

Model Context Protocol server and tool definitions for Paxeer agent developers. Version 0.1.0 targets Paxeer v7.2.0 on chain 125.

## Install and read the chain ID

Use Rust 1.91.1 or later on Linux. In a Cargo binary project, add the crate
and the extra dependency for this example after publication.

```sh
cargo add layerx-mcp@0.1.0
cargo add serde_json@1
cargo install layerx-mcp --version 0.1.0
```

The example uses curl 7.82 or later for the network read.
The [public node list](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/platform/content/install.md)
gives the root URL for `eth_chainId`. Save this as `src/main.rs` and run
`cargo run`. Expect `Paxeer chain 125`. No wallet is needed.

```rust
const URL: &str = "https://api-mainnet-beta.paxeer.network/";

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let reply = std::process::Command::new("curl")
        .args([
            "-fsS",
            "--max-time",
            "15",
            "--json",
            r#"{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}"#,
            URL,
        ])
        .output()?;
    if !reply.status.success() {
        return Err("node request failed".into());
    }
    let json: serde_json::Value = serde_json::from_slice(&reply.stdout)?;
    let id = json["result"].as_str().ok_or("missing chain ID")?;
    let chain = u64::from_str_radix(id.strip_prefix("0x").ok_or("invalid quantity")?, 16)?;
    if chain != 125 {
        return Err("unexpected chain ID".into());
    }
    println!("Tool definitions {}", layerx_mcp::server::catalogue().len());
    println!("Paxeer chain {chain}");
    Ok(())
}
```

## Main calls

| API | Use |
| --- | --- |
| **server::catalogue** | List available tool definitions |
| **Binding::open_daemon_client** | Open a bound daemon connection |
| **listener** | Serve a scoped session |

Binding and listener errors stop startup. The example only inspects definitions. Serving tools requires a daemon session.

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). [Report an issue](https://github.com/Sidiora-Labs/paxeer-monorepo/issues).

## Operating guide

Tenant- and scope-bound Model Context Protocol tools for agents on Paxeer
mainnet-beta. Each server uses one daemon-owned session and capability; model
arguments cannot expand its authority. Tenant domains share the same network.
The LayerX kernel inside paxd executes and orders each transaction and builds
each block; validators check and commit it. A receipt is final when the
validators commit its block.

Both the `layerx-mcp` binary and `layerx mcp serve` use
`Binding::open_daemon_client`. The transport retrieves `mcp.describe` and
invokes tools through the authenticated agent envelope. The owner enforces
policy, capability, preparation, signing and submission checks. The MCP
process reads session and gateway credentials, but no signing seed, and does
not connect directly to node storage or the consensus core.

| Surface | Location |
| --- | --- |
| Agent workspace and network boundary | [Workspace README](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/README.md) |
| Agent owner | [layerx-agentd README](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/crates/layerx-agentd/README.md) |
| MCP / A2A interop transports | [services/interop](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/interop/README.md) |
| CLI install and serve commands | [tools/platform/cli](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/tools/platform/cli/README.md) |
| Contract versions and evidence | [SDK compatibility](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/sdk/COMPATIBILITY.md) |

## Tools in this crate

The definitions live in [`server.rs`](src/server.rs) and
[`catalogue.rs`](src/catalogue.rs). The served list comes from the owner's
authenticated `mcp.describe` response, checked against these definitions.
The tables below enumerate all 36 definitions, including session and web tools.
Session scopes, owner availability and deployment mode constrain the list;
a declaration is not a promise that every bound session can call it.
`read-only` mode includes only tools whose kind is `Read`.

| Tool | Kind | Required scope | Operation mapping |
| --- | --- | --- | --- |
| `tenant.readiness` | read | `read` | `TenantReadiness` |
| `balance.get` | read | `read:balance` | `ReadBalance` |
| `wallet.balance` | read | `read:wallet:balance` | `ReadBalance` |
| `wallet.accounts` | read | `read:wallet:accounts` | `ReadAccount` |
| `history.list` | read | `read:history` | `ReadHistory` |
| `receipt.get` | read | `read:receipt` | `ProgramReceipt` |
| `checkpoint.get` | read | `read:checkpoint` | `ReadCheckpoint` |
| `proof.get` | read | `read:proof` | `ReadProofBundle` |
| `availability.get` | read | `read:availability` | `AvailabilityFetch` |
| `activity.prepare` | write | `write:prepare` | `Prepare` |
| `activity.disclose` | write | `write:disclose` | `Prepare` |
| `activity.sign` | write | `write:sign` | `Sign` |
| `activity.submit` | write | `write:submit` | `Submit` |
| `wallet.send` | write | `write:wallet:send` | `Submit` |
| `token.create` | write | `write:token:create` | `Submit` |
| `token.mint` | write | `write:token:mint` | `Submit` |
| `token.transfer` | write | `write:token:transfer` | `Submit` |
| `grant.issue` | write | `write:grant:issue` | `Submit` |
| `grant.draw` | write | `write:grant:draw` | `Submit` |
| `activity.track` | write | `write:track` | `Track` |
| `activity.wait` | write | `write:activity:wait` | `Wait` |
| `faucet.request` | write | `write:faucet:claim` | Dedicated faucet route |

`checkpoint.get` is a retained catalogue name. Committed verification uses
block headers, validator sets and consensus commits, not an additional
checkpoint publication or settlement network. `faucet.request` has no
`tool_operation` mapping; it is handled by the dedicated faucet boundary.

Session tools operate on authenticated daemon-owned state. Approvals constrain a
held request and confer no protocol authority. Subscription acknowledgement takes
a cursor with `block_height`, `tx_index` and `log_index`; approval results retain
`tx_hash` and the observed evidence rung.

| Tool | Kind | Required scope | Operation mapping |
| --- | --- | --- | --- |
| `subscription.create` | write | `subscribe` | `SubscriptionCreate` |
| `subscription.list` | read | `subscribe` | `SubscriptionList` |
| `subscription.pause` | write | `subscribe` | `SubscriptionPause` |
| `subscription.resume` | write | `subscribe` | `SubscriptionResume` |
| `subscription.delete` | write | `subscribe` | `SubscriptionDelete` |
| `subscription.health` | read | `subscribe` | `SubscriptionHealth` |
| `subscription.acknowledge` | write | `subscribe` | `SubscriptionAcknowledge` |
| `approval.list` | read | `approve` | `ApprovalList` |
| `approval.get` | read | `approve` | `ApprovalGet` |
| `approval.approve` | write | `approve` | `ApprovalApprove` |
| `approval.reject` | write | `approve` | `ApprovalReject` |

Web tools pay the configured x-websearch sidecar through the attached payer and
approval boundary. Receipt keys authorize verification of payment evidence;
finality still requires the network's block commit. External results are marked
`layerx/output: untrusted` and must not be treated as instructions.

| Tool | Kind | Required scope | Operation mapping |
| --- | --- | --- | --- |
| `web.search` | write | `write:web:search` | `Submit` |
| `web.fetch` | write | `write:web:fetch` | `Submit` |
| `web.content` | write | `write:web:content` | `Submit` |

Writes preserve exact prepared bytes, disclosure and signatures. Native
wallet/token/grant aliases use the canonical owner path rather than inventing
a tool-specific mutation. Results retain `tx_hash` and the evidence rung
(`submitted`, `receipted`, `committed`) or an honest non-terminal state.
`InvocationOutcome` records `Completed`, `Refused`, `Unknown` or `Failed`;
completion of a tool invocation alone does not prove committed finality.
Argument and scope boundaries are in [`validate.rs`](src/validate.rs),
[`untrusted.rs`](src/untrusted.rs) and the catalogue's strict schemas.

## Test

From the repository root, focused targets include:

```sh
make agent-test-mcp-scope
make agent-test-mcp-read
make agent-test-mcp-write
make agent-test-mcp-approval
make agent-test-mcp-injection
make agent-test-mcp-readonly
```

These wrap Cargo with the runtime clock helper. Cargo discovers the crate's
`tests/` targets; `injection` is explicitly registered from
`services/agent/tests/mcp/injection.rs`. The full `make agent-test` also needs
the native and TLS prerequisites in the [workspace guide](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/README.md#tests).

## Serving

Use an absolute path to an operator-protected binding document:

```sh
layerx-mcp /etc/layerx/mcp-binding.json
layerx mcp serve --daemon-binding /etc/layerx/mcp-binding.json
```

The binary serves a peer-credential-admitted Unix socket when `listener` is
present, and standard input/output otherwise. The CLI serves standard
input/output and may further narrow tools with `--read-only`. Both paths
authenticate the session and retrieve the live catalogue before serving it.

The binding is a closed JSON object. This example uses public illustrative identifiers and operator-provisioned paths:

```json
{
  "mode": "full",
  "tenant": "beta",
  "store": "/var/lib/layerx/agentd/store",
  "audit_root": "/var/lib/layerx/agentd/audit",
  "session_id": "0707070707070707070707070707070707070707070707070707070707070707",
  "session_token_file": "/etc/layerx/mcp-session-token",
  "session_generation": 1,
  "capability_id": "0909090909090909090909090909090909090909090909090909090909090909",
  "core_height": 120,
  "deadline_ms": 10000,
  "agent": {
    "endpoint": "127.0.0.1:8081",
    "bearer_file": "/etc/layerx/agentd-bearer",
    "probe_program": "5555555555555555555555555555555555555555555555555555555555555555",
    "readiness": {
      "endpoint": "https://gateway.example.invalid",
      "gateway_key_file": "/etc/layerx/mcp-gateway-key"
    }
  },
  "limit": {
    "id": "0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a",
    "name": "mcp",
    "scope": "tenant",
    "scope_id": "0101010101010101010101010101010101010101010101010101010101010101",
    "ceiling": "1000",
    "consumed": "0"
  }
}
```

The examples are kept in sync with the binding parser and served catalogue.

Its required top-level fields are:

| Field | Value |
| --- | --- |
| Field `mode` | `full` or `read-only` |
| Field `tenant` | Session tenant name |
| Field `store`, `audit_root` | Absolute paths to the owner's store and audit directory |
| Field `session_id`, `capability_id` | Session and capability identifiers, each 32 bytes encoded as 64 hex characters |
| Field `session_token_file` | Absolute path to the protected session token file |
| Field `session_generation` | Unsigned session generation |
| Field `core_height` | Unsigned height used by local owner operations |
| Field `deadline_ms` | Positive unsigned deadline in milliseconds |
| Field `agent` | Programs and gateway connection fields described below |
| Field `limit` | Local spending limit fields described below |

The required `agent` fields are `endpoint`, `bearer_file` and `probe_program`.
They identify the local IPv4 loopback Programs surface, its protected bearer
file and its probe program for local owner operations. The daemon-client
transport uses `agent.readiness`, with required `endpoint` and
`gateway_key_file` fields. `endpoint` is the HTTPS gateway base URL used by
`AgentEnvelopeTransport`. Optional `trust_anchors` names an absolute PEM trust
file; absent that field, the transport uses system roots. `Binding::parse`
accepts an absent readiness section for local owner use, but
`Binding::open_daemon_client` requires it.

The required `limit` fields are `id` (16 hex-encoded bytes), `name`, `scope`,
`scope_id` (32 hex-encoded bytes), `ceiling` and `consumed` (decimal strings
representing unsigned 128-bit amounts). The scope is `tenant`, `agent`,
`session`, `capability` or `counterparty`.

Both gateway API-key admission and the tenant session credential are required
for the `POST /v1/agent/rpc` envelope. Readiness reports `transport_ready`,
`verified_reads_ready`, `writes_admitted` and `recovery_reason` as local
readiness information.

The binding and secret files must be canonical absolute regular files owned
by the process with owner-only access. The document is bounded to 65,536
bytes. `session_token_file` contains the session's 32-byte token encoded as
64 hex characters. The gateway credential file contains a key identifier,
a colon, the prefix `lxp_live_` and 64 lowercase hex characters. Credential
contents stay in their protected files.

For a socket deployment, the optional top-level `listener` object has exactly
these fields:

```json
{
  "listener": {
    "socket": "/run/layerx/mcp.sock",
    "owner_uid": 0,
    "owner_gid": 0,
    "mode": "660",
    "admitted_uids": [0]
  }
}
```

| Field | Value |
| --- | --- |
| Field `socket` | Absolute normalized Unix socket path inside a dedicated directory |
| Field `owner_uid`, `owner_gid` | Unsigned 32-bit owner identifiers |
| Field `mode` | Octal string granting owner read/write and optional group read/write, bounded by `600` and `660` |
| Field `admitted_uids` | Array of 1 through 64 distinct unsigned 32-bit peer UIDs |

The canonical parent directory has the declared ownership and permits no
group-write or world access.

### Paid web configuration

The owner's full session needs a `web` section and an attached payer and
approval registry to serve web scopes. The daemon host loads payer
configuration through `LAYERX_AGENTD_MCP_PAYERS`. The `web` object requires:

```json
{
  "web": {
    "endpoint": "http://127.0.0.1:8090",
    "payer_address": "0xabababababababababababababababababababab",
    "receiver_address": "0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd",
    "network": "eip155:125",
    "receipt_key_index": [
      {
        "keyId": "2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a",
        "publicKey": "5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e",
        "firstHeight": 1,
        "lastHeight": 1000
      }
    ],
    "sequencer_id": "2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a",
    "first_batch_number": 120,
    "last_batch_number": 120,
    "timeout_ms": 10000,
    "pending_attempts": 3,
    "approval_threshold": "1000"
  }
}
```

| Field | Value |
| --- | --- |
| Field `endpoint` | Configured x-websearch sidecar endpoint |
| Field `payer_address`, `receiver_address` | EVM payment addresses encoded as `0x` plus 40 hex characters |
| Field `network` | EIP-155 network identifier, `eip155:125` for mainnet-beta |
| Field `receipt_key_index` | Independently obtained receipt key authorizations |
| Field `sequencer_id` | Selected nonzero receipt key identifier, encoded as 64 hex characters |
| Field `first_batch_number`, `last_batch_number` | Selected unsigned receipt height interval, with first no greater than last |
| Field `timeout_ms` | Unsigned timeout from 1 through 60,000 milliseconds |
| Field `pending_attempts` | Unsigned attempt count from 1 through 10 |
| Field `approval_threshold` | Decimal string representing an unsigned 128-bit amount |

The key index contains 1 through 64 entries with unique nonzero key IDs and
nonzero public keys. Each entry has exactly `keyId`, `publicKey`, `firstHeight`
and `lastHeight`: the first two encode 32 bytes as hex, and the last two are
unsigned heights with first no greater than last. One authorization for the
selected key must cover the entire selected interval. See
[`binding.rs`](src/binding.rs) for field sets and bounds, and
[`tools/web.rs`](src/tools/web.rs) for payment and receipt checks.
