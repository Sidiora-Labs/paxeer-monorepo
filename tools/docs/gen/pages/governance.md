# Governance proposal types

Chain governance runs in `paxd`. The LayerX kernel inside `paxd` executes and
orders each transaction and builds each block; validators check and commit it. A
receipt is final when its block is committed.

This reference covers Go proposal declarations and their execution handlers,
plus the kernel governance constants. A retained declaration does not by itself
mean that a proposal can execute on the merged network.

## Chain proposal types

The application registers proposal handlers in [node/app.go](../../node/app.go).
The tables catalogue `ProposalType*` constants in `modules/` and `sdk/x/`;
IBC and conditionally enabled CosmWasm proposal handlers are also registered
by the application. Active types still require valid content, governance
approval, and the target module's authority and lifecycle checks.

### Active proposal types

{{active}}

`Text` is a signaling proposal: its handler makes no state change.
The [upgrade handler](../../sdk/x/upgrade/handler.go) schedules the supplied
plan for `SoftwareUpgrade` and clears the pending plan for
`CancelSoftwareUpgrade`.

`LayerXBridge` executes the bridge module's authority-checked messages through
the [bridge handler](../../modules/layerxbridge/handler.go). `LayerX` validates
its carried messages and dispatches them to registered message services through
the [LayerX governance handler](../../modules/layerxgov/handler.go). Each
handler applies its messages atomically. The `LayerX` proposal type remains
active, but it cannot bypass a target module's retirement checks.

### Historical declarations

These constants remain in the source and proposal codecs for compatibility.
They do not describe executable operations on the merged network.

{{historical}}

The seven deprecated pointer handlers in [modules/evm/gov.go](../../modules/evm/gov.go)
return `proposal type deprecated`. The active native-pointer proposal is
`AddERCNativePointerV2`; `PointerBinding` has a separate active handler in
[modules/evm/handler.go](../../modules/evm/handler.go).

The [custody handler](../../modules/layerxcustody/handler.go) remains registered,
but checks retirement before validating or executing content. Its
[retirement check](../../modules/layerxcustody/keeper/retire.go) observes the
recorded `v7.0` activation at the current height, or an imported retirement
marker. Once retired, it returns `ErrModuleRetired` in codespace
`layerxcustody`, code `29`, without executing proposal messages. Historical
execution before retirement also requires the recorded `v6.12.0` activation;
without that activation it returns `ErrGovernanceNotActive` (code `25`).
See the [custody error declarations](../../modules/layerxcustody/types/errors.go)
and [activation check](../../modules/layerxcustody/keeper/keeper.go).

### Governance precompile submission

The governance precompile at `{{address}}`
accepts a smaller set through `submitProposal(string)`: `Text`,
`ParameterChange`, `SoftwareUpgrade`, `CancelSoftwareUpgrade`, and
`CommunityPoolSpend`. An empty JSON `type` selects `Text`. Other chain proposal
types require their native submission path; appearing in the tables above
does not make them accepted by this precompile.

Source: [precompiles/gov/handler.go](../../precompiles/gov/handler.go) and
[Gov.sol](../../precompiles/gov/Gov.sol). See also the
[precompile reference](precompiles.md) and [CLI reference](cli.md).

## Kernel governance (`include/layerx/lxp_governance.h`)

The [kernel governance header](../../include/layerx/lxp_governance.h) declares
the following activity identifiers, effect bits, and rollout scopes. These are
kernel constants within the same network, distinct from the Go proposal type
strings above. Effect bits describe attempted changes; they do not grant
permission to perform those changes. For example,
[`lxp_gov_module_enable`](../../src/modules/governance/lxp_emergency.c) refuses
any nonzero attempted effect mask with `LXP_ERR_AUTH_SCOPE`.

{{kernel}}
