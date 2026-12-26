# @sidioralabs/paxeer-names

Resolve native `.pax` sites on Paxeer chain 125 with Node 22 or later.

## Quickstart

Use a local EVM RPC on port 8545 and a trusted consensus RPC on port 26657.
For other ports or hosts, set `NAMES_RPC_URL` and `NAMES_CONSENSUS_RPC_URL`.
After installing from npm or a local tarball, run the packaged example with
a registered name. An unregistered name prints `never_made`.

```sh
npm install @sidioralabs/paxeer-names@0.2.3
node node_modules/@sidioralabs/paxeer-names/examples/quickstart.mjs example.pax
```

In your own ESM application:

```js
import { resolveContent, tendermintHeaders } from '@sidioralabs/paxeer-names';

const chainId = 'hyperpax_125-1';
const site = await resolveContent('example.pax', {
  rpcUrl: process.env.NAMES_RPC_URL || 'http://127.0.0.1:8545',
  chainId,
  headers: tendermintHeaders(
    process.env.NAMES_CONSENSUS_RPC_URL || 'http://127.0.0.1:26657',
    { chainId }
  ),
});
console.log(site);
```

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

The kit reads the consensus tip before requesting all slots at `latest`.
After verifying the batch against one root it reads the consensus tip again.
It searches newest first, starting with the latest available header and
going back as far as 12 commits below the original tip. It checks new
headers up to 12 commits above the higher of those two tips. Later tips
cannot extend the search. The search stops after 15 seconds at most.
A missing match is final.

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
does not start a new attempt. If both requests fail, the read fails.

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
An old proof can still verify after a name is sold or expires. Choose a current consensus source independently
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
| `tendermintHeaders`, `verifiedTendermintHeaders` | Read headers from a trusted endpoint or verify them with a trusted validator set. |

For fixed storage tags use `nodeOwnerSlot`, `nodeResolverSlot`,
`nodeVersionSlot`, `nodeParentSlot`, `nodeParentVersionSlot`, `nodeDepthSlot`,
`tokenExpirySlot(labelhash(label))`, `gracePeriodSlot()`, `recordAddrSlot`,
`recordNameSlot` and `recordTextSlot`. The record helpers take the node and
version, and the text helper hashes its final string key.

Apache-2.0. See LICENSE and NOTICE.
