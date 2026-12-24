# Security Policy

Paxeer X Network handles authorization, accounting, custody, bridging and settlement of real value.

## Report privately

Report suspected vulnerabilities to the team privately by emailing [security@paxeer.app](mailto:security@paxeer.app). Do not discuss vulnerabilities in public issues or pull requests.

## Bug bounty

The [Paxeer bug bounty programme](https://www.paxeer.app/bug-bounty) rewards vulnerabilities in the in-scope code listed below, subject to the out-of-scope exclusions. One reward in USD is paid per unique vulnerability; if reports are duplicates, only the first reporter receives the reward.

- Critical: $10,000-$50,000 — could move or destroy funds, or change what the network considers final
- High: $5,000-$10,000 — a serious security or stability weakness that does not by itself lose funds
- Medium: $1,000-$5,000 — limited impact, or exploitable only under specific conditions
- Low: $100-$1,000 — minor issues and informational findings

Stop testing at a proof of concept. Never move funds that are not your own, and follow the testing restrictions above. Keep the issue private until it is fixed and the advisory is published.

### Response SLAs

Our security team handles reports on a best-effort basis. These targets are
not binding, and exceptions may occur due to complexity or team availability.
If a target is missed, the provided escalation path is intended to facilitate
a status review.

- **Receipt acknowledgement:** Within 48 hours of report submission
- **Initial triage & scope/severity decision:** Within 5 business days of receipt
- **Status updates:** Provided every two weeks while remediation is in progress
- **Resolution & coordinated disclosure:** Target remediation timelines depend on
  severity (Critical: 7 calendar days, High: 14 calendar days, Medium: 30
  calendar days, Low: 60 calendar days)
- **Escalation path:** If a response target is missed, you may escalate by emailing
  <security@paxeer.app> with the reference to your original advisory or report.

## Scope

In scope is the code in this repository, including:

- the Paxeer X chain node and its modules, precompiles, RPC and storage (`node/`, `modules/`, `precompiles/`, `rpc/`, `consensus/`, `storage/`, `engine/` and the other root Go packages)
- the LayerX kernel, its programs and `layerxctl` (`src/`, `include/`, `cmd/`, `programs/`)
- the vendored dependency trees the node builds from (`core/deps/`)
- the Solidity contracts (`contracts/`, `contracts/bridge/`, `contracts/launchpad/`)
- off-chain services, SDKs and applications (`services/`, `sdk/`, `apps/`)

The root directories of the chain node and the kernel move under `core/` in a later release.

Out of scope:

- third-party services and integrations
- issues already known or reported
- social engineering
- defects that need a compromised validator, governance or operator key, unless the code fails to enforce a limit it claims to enforce
- denial of service by sheer traffic volume against hosted endpoints
- findings from automated scanners without a demonstrated impact
- defects in an upstream project that do not affect how this repository uses it; report those upstream

A conduct concern that is not a vulnerability follows [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Supported versions

Security updates are provided for the `main` branch and the release version recorded in `tools/release/version.json`. Fixes are typically included in the next scheduled release following verification.