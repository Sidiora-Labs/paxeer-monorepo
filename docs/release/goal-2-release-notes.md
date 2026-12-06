# Goal 2 network release notes (draft)

Status: unreleased and unscheduled. No upgrade height is assigned.

The stage-2 consensus plan is `GOAL2_PLAN_NAME`, currently `v7.1.0`.
It is separate from the `v7.0` merge plan. A release rename changes the
constant in `precompiles/setup.go` and the corresponding `node/tags` entry.
`node/upgrades_goal2.go` exports that same constant to the node.

At the plan height the handler enables `Goal2Flags.V2Live`. Pricefeed `0x1020`
then serves `getRound` and `getRounds`, including newest source time,
reporting power, dispersion and round sequence. Existing price views keep
their ABI and gas table. Aggregation records the extension only while live.

The pure PMM math precompile at `0x101F` becomes available at the same height.
It implements contract version 1.1.0 and charges 2,000 plus 16 per calldata
byte. Calls through the fast execution path fall back to ordinary execution.
Historical execution retains the previous precompile implementations and
withholds PMM below the plan.

Plan info is an optional JSON object with one optional boolean field:

```json
{"first_in_block": true}
```

Only explicit `true` enables `OpenAggregationLive`. Empty info, `{}` and
`{"first_in_block": false}` leave it disabled. Null, non-object values,
unknown fields, duplicate fields, non-boolean values and trailing data are
refused before state writes. The handler also requires the plan name and
height to match the executing block. Both governed and operator-file plans
retain and validate this info. Registration does not schedule a plan.

The application's pricefeed keeper sends aggregate logs to the EVM keeper.
MidBlock snapshots aggregates, aggregates observations, then emits changed
markets only while V2Live. Kind-4 receipts use the `pricefeed-aggregate` hash
domain and provisional index `MaxUint32 - 4`. Kinds 1-3 retain their identity
and indices. Unchanged rounds emit no additional logs.

Before scheduling, qualification must demonstrate the plan boundary on the
sequencer, fast follower and ordinary follower, including receipt equality,
historical replay and first-in-block behavior for the chosen plan info.
This draft records implementation only; it does not certify those release
gates, submit a proposal, select a halt height or authorize a rollout.
