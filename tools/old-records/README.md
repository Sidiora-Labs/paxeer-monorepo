# Old custody and exchange records

`old-records.mjs` reads the records behind 15 view functions that the
network no longer serves: 13 of `layerxCustody` (`0x1013`) and two of
`layerxExchange`, the module at `0x1015` before native perps. The records
stay in the node's state; this command looks them up. It only reads.

It needs Node.js 22 or later and nothing else. Give it the consensus RPC
of a Paxeer node, the service that answers `/status` (not the EVM RPC), with `--rpc` or `OLD_RECORDS_RPC`.
A remote node must use `https`. On the public API of the network the consensus
route ends in `/comet`.

```sh
export OLD_RECORDS_RPC=http://127.0.0.1:26657
node tools/old-records/old-records.mjs depositCount
node tools/old-records/old-records.mjs getDepositByIndex 1
node tools/old-records/old-records.mjs getDeposit "$DEPOSIT_ID" --height 45733999
```

`DEPOSIT_ID` is a deposit id, `0x` and 64 hex digits. Block 45733999 is the last one before the v7.0 merge.

| Name | Value | Answer |
| --- | --- | --- |
| `assetByPointer` | token address | asset id |
| `getAsset` | asset id | asset settings and totals |
| `nativeAssetId` | | asset id of the network coin |
| `depositCount` | | number of deposits |
| `depositNonce` | depositor address, asset id | number of deposits that depositor made of that asset |
| `getDeposit` | deposit id | deposit |
| `getDepositByIndex` | position, from 1 | deposit |
| `depositRootAuthority` | | authority key |
| `depositRootRegistered` | checkpoint id | true or false |
| `depositRegistrationDigest` | checkpoint id | registered digest |
| `getClaim` | claim id | withdrawal claim |
| `nullifierStatus` | nullifier | none, reserved, consumed or cancelled |
| `exitEligible` | | true or false, by the last rule before the merge |
| `getIntent` | intent id | exchange instruction |
| `intentNonce` | owner address | number of instructions that owner sent |

## Reading the answer

The command prints JSON. `state` is one of:

- `found`: `value` holds the record. Amounts are in the smallest unit. A 32-byte
  id is printed with `0x`, so you can use it as the next value.
- `not found` or `none set`: this node holds the store at that block and
  says it has no such record. That is one node's word, not proof that the
  record never existed.
- `unknown`: the node could not say, and `reason` tells why. It may be down,
  serve another network, have dropped that block, or no longer hold the
  store. Try another node or a newer block. Do not read `unknown` as zero.

`exitEligible` applies the rule of the last version before the v7.0 merge,
which took its checkpoints from the `layerxanchor` store. It is `unknown` at a
block where that store is missing or its settings are damaged, where the
waiting time in the custody settings is absent or under one hour, or where the
custody store holds checkpoints of its own from an earlier rule. At a block older than the last
rule, the answer is still by the last rule. The exit itself is retired, so
`true` opens nothing.

`block` and `blockTime` name the block every part of the answer comes from:
the one before the newest, or the one in `--height`. `proved` is always
`false`: the answer is the word of one node. Ask your own node, or compare
two nodes at the same `--height`, before you rely on it.

The exit code is 0 for an answer, 3 for `unknown` and 2 for wrong use.

## Tests

```sh
cd tools/old-records && node --test
```

They run offline against `test/records.json`, records written with the Go
types and key functions of the three modules.
