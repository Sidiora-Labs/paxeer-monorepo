# @sidioralabs/paxeer-names

Resolve native `.pax` sites on Paxeer chain 125 with Node 22 or later.

## Quickstart

For a first try use `https://api-mainnet-beta.paxeer.network` for proofs
and `https://api5.mainnet-beta.paxeer.network` for headers. Sidiora runs
both. For independent verification use your own node or another operator
for one of them. See [public RPCs](https://docs.paxeer.app/reference/public-rpc).
Enter the two URLs at the prompts. The first must support Paxeer proofs.

```sh
read -r -p 'Proof RPC URL: ' NAMES_RPC_URL
read -r -p 'Header RPC URL: ' NAMES_HEADER_RPC_URL
export NAMES_RPC_URL NAMES_HEADER_RPC_URL
npm install @sidioralabs/paxeer-names@0.2.3
node node_modules/@sidioralabs/paxeer-names/examples/quickstart.mjs example.pax
```

Replace `example.pax` with your name. An unregistered name prints
`never_made`. In an ESM application the same read looks like this.

```js
import { evmHeaders, resolveContentDetailed } from '@sidioralabs/paxeer-names';

const chainId = 'hyperpax_125-1';
const result = await resolveContentDetailed('example.pax', {
  rpcUrl: process.env.NAMES_RPC_URL,
  chainId,
  headers: evmHeaders(process.env.NAMES_HEADER_RPC_URL, { chainId }),
});
console.log(result);
```

## Choose a header source

* **A second EVM RPC** (`evmHeaders`) supplies the tip, state root and block
  time. Paxeer's EVM block at height h carries the consensus application
  hash and Unix time for that header. The kit checks the EVM chain ID
  (125 by default). EVM RPC does not attest the consensus chain ID or
  validator signatures. You trust the header operator for current headers
  and assume the two operators do not lie together. Two addresses run by
  one operator still mean one operator.
* **Your own consensus node** (`tendermintHeaders`) serves `/commit`.
  The kit checks the consensus chain ID and trusts the node's headers.
* **A pinned validator set** (`verifiedTendermintHeaders` in the library)
  checks the header hash and signatures representing more than two thirds
  of the pinned voting power. Supply a current set independently. A valid
  old commit can be replayed.

The proof covers native storage at height h. Header h + 1 commits that
state and header h gives the time used for expiry. Compare `provenTime`
with a trusted clock before using a site. Different origins are required
even on loopback. Different paths on the same origin do not count.

Set `allowSameOrigin: true` in the resolution options only for your own
trusted node. Use `evmHeaders(url, { chainId, evmChainId: 125 })` to specify
the expected EVM ID explicitly. Supply the consensus ID from trusted
configuration to both the source and the resolver. Each EVM header read
allows 15 seconds and 4 MiB per response. Block times must be positive
Unix seconds at most five minutes ahead of the local clock.

For a consensus node, set `NAMES_CONSENSUS_RPC_URL` instead of
`NAMES_HEADER_RPC_URL` in the example. With neither set the example
uses local ports 8545 and 26657.

## What a proof means

**Limit of 0.1.0.** It proves the last digest only. An expired name can
keep that digest until registration clears it. A subname can keep a stale
digest forever, even after the parent is sold or registered again. Use
0.1.0 only for the October contracts or a name independently known to be live.

Version 0.2.3 defaults to `0x0000000000000000000000000000000000001028` and
refuses other target addresses. It first asks for one `eth_getProof` covering the
digest, owner, resolver, second-level expiry, grace and every level's version,
stored parent and parent version. Absent and zero words count alike.
An unset resolver (including new subnames) uses the native service.
Every node below `pax` must exist and its stored link must match the
expected parent and version. There can be at most eight subname levels.

The kit reads the header tip before requesting all slots at `latest`.
After verifying the batch against one root it reads the header tip again.
Consensus sources search newest first. EVM sources check the initial root
and newer commits first, polling for a new header before searching older
blocks in groups of up to four. The lower bound is 12 commits below the
original tip. The upper bound is 12 commits above the higher of the tips. EVM sources
allow one extra forward commit because state 12 blocks ahead needs its
following header. Later tips cannot extend either bound. Consensus searches
stop after 15 seconds. An EVM follower can catch up within the shared
60-second read deadline. A missing match is final.

If a proof fails verification, reports the wrong height or encounters a
storage proof query failure (RPC −32000, code 26), the kit discards the
batch and waits at least 150 ms before trying again. These failures share a limit
of five tries. The last `ProofError` has `retriesExhausted` set to `true`
if all five fail.

If a whole proof has yet to arrive after one second, the kit asks for
another at `latest`. At most two requests run at once per read. Whole
proof starts are at least one second apart. The first batch to pass
the full proof and header checks wins and cancels the other request.
If either request gets an HTTP error or loses its connection, the kit
waits for the other request if one is open. A transport error alone
does not start a new attempt. The open request retains its normal proof
retry and rate-limit handling. A transport error with no other request
open ends the read.

Operators can raise `sc-historical-proof-rate-limit`, `sc-historical-proof-burst` and
`sc-historical-proof-max-inflight`. A historical proof rate limit or busy
response also triggers a fresh batch. Only after three such refusals,
with no outstanding batch or invalid proof, does the kit switch to
sequential requests at a fixed height and app hash. Each slot gets up
to five tries at that anchor, including code 26 responses, with at least
1.1 seconds between slot requests. Rate limits trigger backoff without
using a proof check. All attempts share a 60-second deadline. If the node
has limited proofs and the deadline expires, the kit throws
`ProofRateLimitError` with code `proof_rate_limited`. Pass an `AbortSignal`
as `signal` to either resolution function to cancel the check.

The result is `{ digest, height, provenTime, endTime, verified: true }`.
Times are bigint Unix seconds. Header h supplies time, header h + 1 commits
the resulting state. The last live second is `endTime = expiry + grace`.
Compare `provenTime`
with your own clock and refuse stale headers or a local time past `endTime`.
An old proof can still verify after a name is sold or expires. Choose a current header source independently
of the storage RPC. `tendermintHeaders` trusts that endpoint, while
`verifiedTendermintHeaders(url, { chainId, validators })` checks both commits against
a pinned validator set. Supply a current set and guard against replay.
Pass the expected consensus `chainId` to the header source and resolution
function. A mismatch throws `ChainIdError` (`wrong_chain`).
The example pins `hyperpax_125-1` for chain 125 unless configured with
`NAMES_CHAIN_ID`. Custom header sources must expose their trusted `chainId`
and enforce it for every header. Without `latestCommit` the search uses
the next 12 headers after `eth_blockNumber` and cannot distinguish an old
answer from a new one, so compare `provenTime` with your own clock.
Existing `HeaderSource` implementations must add
`timeAt(height: bigint): Promise<bigint>` alongside `appHashAt`, or resolution
throws an error naming the missing method.

`resolveContent` returns `null` for no site. `resolveContentDetailed` returns
`status: 'resolved'` and `resolution` or `status: 'unresolved'` and the first
applicable `reason`. Both carry height, provenTime, expiry, endTime, owner
and resolver. Raw words can outlive a name. Only serve a resolved digest.

| Reason | Meaning |
| --- | --- |
| `names_not_active` | No grace parameter on this network. |
| `never_made` | Missing expiry, version or parent. |
| `ended` | Past expiry and grace. |
| `parent_changed_hands` | A parent or version link has changed. |
| `resolver_elsewhere` | The node points to another resolver. |
| `no_digest` | No site digest is set. |

Proof, header, input and transport errors reject the promise. A pause stops
writes while names continue to age. A name whose grace ends during a pause
can be taken afterwards. Governance can call `setReserved` in the pause
and register it again for its owner afterwards.

## API

| Call | Result |
| --- | --- |
| `normalize`, `labelhash`, `namehash` | Validate and lowercase a name, hash one label or derive the complete node. |
| `canonicalManifest`, `parseManifest`, `manifestDigest` | Serialize, validate or hash a site manifest. |
| `encodeContenthash`, `decodeContenthash` | Wrap a digest with the Paxeer tag or recover it. Unknown encodings return null. |
| `contenthashSlot`, `resolveContent`, `resolveContentDetailed` | Derive a slot or request and verify a live record using the native resolver and a header source. The 0.2.3 resolver refuses October contract addresses. Use the 0.1.0 package for those contracts. |
| `verifyStorageProof`, `verifyStorageAbsence` | Check membership or absence against an application hash. |
| `headerHash`, `validatorSetHash`, `voteSignBytes`, `verifyCommit` | Compute consensus inputs and check commit signatures. |
| `evmHeaders`, `tendermintHeaders`, `verifiedTendermintHeaders` | Read independent EVM or consensus headers, or verify commits with a pinned validator set. |

For fixed storage tags use `nodeOwnerSlot`, `nodeResolverSlot`,
`nodeVersionSlot`, `nodeParentSlot`, `nodeParentVersionSlot`, `nodeDepthSlot`,
`tokenExpirySlot(labelhash(label))`, `gracePeriodSlot()`, `recordAddrSlot`,
`recordNameSlot` and `recordTextSlot`. The record helpers take the node and
version, and the text helper hashes its final string key.

Apache-2.0. See LICENSE and NOTICE.
